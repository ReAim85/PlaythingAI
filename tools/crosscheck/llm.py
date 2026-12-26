"""OpenAI-compatible chat client with a fallback provider, input trimming and JSON parsing (plan section 4).

POST {base}/chat/completions with model, messages, temperature 0, and tools when given. The main provider is tried
first; the same request goes to the fallback when the main can't be reached within cfg.llm_connect_timeout seconds,
times out, answers 5xx, or answers 429 twice (one short retry). See docs/architecture.md for the interface.
"""

import copy
import http.client
import json
import re
import time
import urllib.error
import urllib.request

RETRY_429_SECONDS = 2
_CUT_NOTE = "\n[cut to fit the model's input limit]"
_DIFF_RE = re.compile(r'(<untrusted source="diff">)(.*?)(</untrusted>)', re.DOTALL)
_FENCE_RE = re.compile(r"```(?:json|JSON)?\s*\n?(.*?)```", re.DOTALL)


def _refusal(code: int, detail: str, had_key: bool) -> str:
    """A plain sentence for a 4xx answer, instead of the provider's raw JSON."""
    message = detail.strip()
    try:
        parsed = json.loads(detail)
        if isinstance(parsed, list) and parsed:
            parsed = parsed[0]
        err = parsed.get("error", parsed) if isinstance(parsed, dict) else {}
        message = str(err.get("message") or message) if isinstance(err, dict) else message
    except (ValueError, AttributeError):
        pass
    message = " ".join(message.split())[:200]
    if code in (400, 401, 403) and (not had_key or "api key" in message.lower()):
        return ("the LLM refused the request because no valid API key reached it "
                "(in Chainguard Checks, add the stored secret: docs/setup.md step 4; locally, run `master setup`)"
                + (f". It said: {message}" if message else ""))
    return f"the LLM answered HTTP {code}" + (f": {message}" if message else "")


class LLMError(Exception):
    pass


class _ProviderFailed(Exception):
    """This provider can't answer right now (connection, timeout, 5xx, 429, bad reply): try the next one."""


def _opener(read_timeout: float):
    """urllib opener whose connections use the request timeout for connecting, then read_timeout for the answer.

    Proxies from the environment keep working (urllib's ProxyHandler is still in the chain)."""

    class _HTTPS(http.client.HTTPSConnection):
        def connect(self):
            super().connect()
            self.sock.settimeout(read_timeout)

    class _HTTP(http.client.HTTPConnection):
        def connect(self):
            super().connect()
            self.sock.settimeout(read_timeout)

    class _HTTPSHandler(urllib.request.HTTPSHandler):
        def https_open(self, req):
            return self.do_open(_HTTPS, req, context=self._context)

    class _HTTPHandler(urllib.request.HTTPHandler):
        def http_open(self, req):
            return self.do_open(_HTTP, req)

    return urllib.request.build_opener(_HTTPSHandler(), _HTTPHandler())


def _content_len(msg: dict) -> int:
    size = len(msg.get("content") or "") if isinstance(msg.get("content"), str) else len(json.dumps(msg.get("content")))
    if msg.get("tool_calls"):
        size += len(json.dumps(msg["tool_calls"]))
    return size


def _cut(text: str, keep: int) -> str:
    return text[:max(keep, 0)] + _CUT_NOTE


def trim_messages(messages: list[dict], limit: int) -> list[dict]:
    """Copy of messages whose total size fits `limit` characters.

    Later messages (tool results first in practice: they are the longest) are cut longest first. The system message
    and the first user message stay whole unless they alone exceed the limit; then the untrusted diff inside them is
    cut, with a note."""
    msgs = [copy.copy(m) for m in messages]
    total = sum(_content_len(m) for m in msgs)
    if limit <= 0 or total <= limit:
        return msgs
    protected = set()
    for role in ("system", "user"):
        for i, m in enumerate(msgs):
            if m.get("role") == role:
                protected.add(i)
                break
    floor = 200
    while total > limit:
        cands = [i for i, m in enumerate(msgs) if i not in protected and isinstance(m.get("content"), str)
                 and len(m["content"]) > floor + len(_CUT_NOTE)]
        if not cands:
            break
        i = max(cands, key=lambda k: len(msgs[k]["content"]))
        text = msgs[i]["content"]
        keep = max(floor, len(text) - (total - limit) - len(_CUT_NOTE))
        msgs[i]["content"] = _cut(text, keep)
        total = sum(_content_len(m) for m in msgs)
    for i in sorted(protected):
        if total <= limit:
            break
        text = msgs[i].get("content")
        if not isinstance(text, str):
            continue
        match = _DIFF_RE.search(text)
        if not match:
            continue
        inner = match.group(2)
        keep = max(0, len(inner) - (total - limit) - len(_CUT_NOTE))
        msgs[i]["content"] = text[:match.start(2)] + _cut(inner, keep) + text[match.end(2):]
        total = sum(_content_len(m) for m in msgs)
    return msgs


def parse_json(text) -> dict | None:
    """The one JSON object in a reply: plain, inside ```json fences, or with prose around it. None if there is none."""
    if isinstance(text, dict):
        return text
    if not isinstance(text, str) or not text.strip():
        return None
    candidates = [text.strip()] + [m.group(1).strip() for m in _FENCE_RE.finditer(text)]
    for cand in candidates:
        try:
            obj = json.loads(cand)
        except ValueError:
            continue
        if isinstance(obj, dict):
            return obj
    decoder = json.JSONDecoder()
    for start in [m.start() for m in re.finditer(r"\{", text)]:
        try:
            obj, _ = decoder.raw_decode(text, start)
        except ValueError:
            continue
        if isinstance(obj, dict):
            return obj
    return None


def tool_args(call: dict) -> dict:
    """Arguments of one tool call as a dict, whether the provider sent a JSON string or an object."""
    raw = (call.get("function") or {}).get("arguments")
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        obj = parse_json(raw)
        return obj if isinstance(obj, dict) else {}
    return {}


def _normalize(message: dict) -> dict:
    """The assistant message with content str|None and tool_calls whose arguments are JSON strings.

    Other fields of each tool call (Gemini's extra_content with its thought signature) are kept, because the
    provider wants them back unchanged in the next request."""
    calls = []
    for i, call in enumerate(message.get("tool_calls") or []):
        if not isinstance(call, dict):
            continue
        call = copy.deepcopy(call)
        fn = call.get("function") or {}
        args = fn.get("arguments")
        if not isinstance(args, str):
            fn["arguments"] = json.dumps(args if args is not None else {})
        call["function"] = fn
        call.setdefault("type", "function")
        if not call.get("id"):
            call["id"] = f"call_{i}"
        calls.append(call)
    content = message.get("content")
    if isinstance(content, list):  # some providers send content parts
        content = "".join(p.get("text", "") for p in content if isinstance(p, dict))
    out = {"role": "assistant", "content": content if isinstance(content, str) else None, "tool_calls": calls}
    return out


class LLM:
    def __init__(self, cfg, reporter):
        self.cfg = cfg
        self.reporter = reporter
        self.last_provider = ""

    def available(self) -> bool:
        return self.cfg.has_llm()

    def _providers(self) -> list[tuple[str, str, str, str]]:
        cfg = self.cfg
        out = [("main", cfg.llm_base_url, cfg.llm_model, cfg.llm_api_key)]
        if cfg.llm_fallback_base_url or cfg.llm_fallback_model:
            base = cfg.llm_fallback_base_url or cfg.llm_base_url
            key = cfg.llm_fallback_api_key or (cfg.llm_api_key if base == cfg.llm_base_url else "")
            out.append(("fallback", base, cfg.llm_fallback_model or cfg.llm_model, key))
        return out

    def chat(self, messages: list[dict], tools: list[dict] | None = None, json_mode: bool = False) -> dict:
        if not self.available():
            raise LLMError("no LLM configured (LLM_BASE_URL and LLM_MODEL)")
        trimmed = trim_messages(messages, self.cfg.llm_max_input_chars)
        failures = []
        for name, base, model, key in self._providers():
            body = {"model": model, "messages": trimmed, "temperature": 0}
            if tools:
                body["tools"] = tools
                body["tool_choice"] = "auto"
            if json_mode and self.cfg.llm_json_mode:
                body["response_format"] = {"type": "json_object"}
            try:
                reply = self._post(base, key, body)
            except _ProviderFailed as exc:
                failures.append(f"{name}: {exc}")
                self.reporter.log(f"LLM {name} provider failed: {exc}")
                continue
            self.last_provider = name
            return reply
        raise LLMError("; ".join(failures) or "no provider")

    def _post(self, base: str, key: str, body: dict) -> dict:
        url = base.rstrip("/") + "/chat/completions"
        data = json.dumps(body).encode("utf-8")
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if key:
            headers["Authorization"] = f"Bearer {key}"
        opener = _opener(self.cfg.llm_timeout)
        for attempt in (1, 2):
            req = urllib.request.Request(url, data=data, headers=headers, method="POST")
            try:
                with opener.open(req, timeout=self.cfg.llm_connect_timeout) as resp:
                    raw = resp.read()
            except urllib.error.HTTPError as exc:
                detail = exc.read()[:300].decode("utf-8", "replace") if exc.fp else ""
                exc.close()
                if exc.code == 429 and attempt == 1:
                    time.sleep(RETRY_429_SECONDS)
                    continue
                if exc.code == 429 or exc.code >= 500:
                    raise _ProviderFailed(f"HTTP {exc.code} {detail}".strip())
                raise LLMError(_refusal(exc.code, detail, bool(key)))
            except (urllib.error.URLError, OSError, http.client.HTTPException) as exc:
                raise _ProviderFailed(f"{type(exc).__name__}: {getattr(exc, 'reason', exc)}")
            try:
                message = json.loads(raw)["choices"][0]["message"]
                if not isinstance(message, dict):
                    raise TypeError("message is not an object")
            except (ValueError, KeyError, IndexError, TypeError) as exc:
                raise _ProviderFailed(f"unreadable reply ({exc}): {raw[:200]!r}")
            return _normalize(message)
        raise _ProviderFailed("HTTP 429")

    def ask_json(self, messages: list[dict]) -> dict | None:
        """chat() and parse one JSON object; one retry asking for JSON only. Raises LLMError if no provider answers."""
        reply = self.chat(messages, json_mode=True)
        obj = parse_json(reply.get("content"))
        if obj is not None:
            return obj
        retry = list(messages) + [
            {"role": "assistant", "content": reply.get("content") or ""},
            {"role": "user", "content": "Reply with JSON only: exactly one JSON object, no other text."},
        ]
        return parse_json(self.chat(retry, json_mode=True).get("content"))
