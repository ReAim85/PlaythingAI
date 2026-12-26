"""The agent loop: tools, limits, text mode, off mode, and checking the answer (plan section 5).

investigate() asks the model one question, lets it look things up with the ToolBox (AGENT_MODE=tools or text), and
checks the verdict before anyone sees it: evidence must point at real lines, done/intended needs evidence, the
verdict must be one the caller allows. It never raises; any failure gives verdict "unclear" with the reason.
"""

import json
import os
import re
import time
from dataclasses import dataclass, field

from llm import parse_json, tool_args

PROMPT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "prompts")
FINAL_ASK = "No more lookups. Submit your verdict now."
_LOG_ITEM_CHARS = 2000
_PLACEHOLDER_RE = re.compile(r"\{(QUESTION|MAX_STEPS|GIT_FACTS|UNTRUSTED|TOOLS)\}")
_MARKER_RE = re.compile(r"<(/?)(untrusted)", re.IGNORECASE)


@dataclass
class Verdict:
    verdict: str
    reason: str = ""
    missing: list[str] = field(default_factory=list)
    evidence: list[dict] = field(default_factory=list)
    injection_seen: bool = False
    confidence: float = 0.0
    provider: str = ""
    notes: list[str] = field(default_factory=list)
    low_confidence: bool = False


def _read_prompt(name: str) -> str:
    with open(os.path.join(PROMPT_DIR, name), encoding="utf-8") as fh:
        return fh.read()


def _fill(template: str, values: dict) -> str:
    # One pass, so placeholder-looking text inside the values is never replaced again.
    return _PLACEHOLDER_RE.sub(lambda m: str(values.get(m.group(1), m.group(0))), template)


def escape_untrusted(text: str) -> str:
    """Untrusted text can't open or close an <untrusted> block of its own."""
    return _MARKER_RE.sub(lambda m: f"&lt;{m.group(1)}{m.group(2)}", text or "")


def untrusted_block(source: str, text: str) -> str:
    source = re.sub(r"[^A-Za-z0-9_. :/-]", "_", source)
    return f'<untrusted source="{source}">{escape_untrusted(text)}</untrusted>'


def build_system_prompt(question: str, git_facts: str, untrusted: dict, max_steps: int) -> str:
    blocks = "\n".join(untrusted_block(src, text) for src, text in (untrusted or {}).items())
    return _fill(_read_prompt("agent_system.txt"),
                 {"QUESTION": question, "MAX_STEPS": max_steps, "GIT_FACTS": git_facts, "UNTRUSTED": blocks}).strip()


def _short(text: str, limit: int = _LOG_ITEM_CHARS) -> str:
    text = text or ""
    return text if len(text) <= limit else text[:limit] + f" [... {len(text) - limit} more characters]"


def _as_float(value, default: float = 0.0) -> float:
    try:
        return min(1.0, max(0.0, float(value)))
    except (TypeError, ValueError):
        return default


def _as_int(value) -> int:
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def check_verdict(cfg, obj: dict, allowed: list[str], evidence_ok, provider: str = "") -> Verdict:
    """The model's verdict, checked (plan section 5, "Checking the answer")."""
    if not isinstance(obj, dict):
        return Verdict("unclear", reason="The AI gave no readable verdict.", provider=provider,
                       notes=["no verdict object in the reply"])
    notes = []
    verdict = str(obj.get("verdict") or "").strip()
    reason = str(obj.get("reason") or "").strip()
    raw_missing = obj.get("missing") or []
    missing = [str(m) for m in raw_missing] if isinstance(raw_missing, list) else [str(raw_missing)]
    raw_evidence = obj.get("evidence") or []
    if not isinstance(raw_evidence, list):
        raw_evidence = []
    evidence, dropped = [], []
    for item in raw_evidence:
        if not isinstance(item, dict):
            dropped.append(str(item)[:80])
            continue
        file = str(item.get("file") or "").strip()
        line = _as_int(item.get("line"))
        try:
            ok = bool(file) and line > 0 and bool(evidence_ok(file, line))
        except Exception:
            ok = False
        if ok:
            evidence.append({"claim": str(item.get("claim") or ""), "file": file, "line": line})
        else:
            dropped.append(f"{file or '?'}:{line}")
    if dropped:
        notes.append(f"dropped {len(dropped)} evidence item(s) that don't point to a valid line in the code under "
                     f"test: {', '.join(dropped[:10])}")
    if verdict not in allowed:
        notes.append(f"verdict {verdict!r} is not one of {', '.join(allowed)}; changed to unclear")
        verdict = "unclear"
    if verdict in ("done", "intended") and not evidence:
        notes.append(f"verdict {verdict!r} had no valid evidence; changed to unclear")
        verdict = "unclear"
    injection = obj.get("injection_seen")
    injection = injection is True or (isinstance(injection, str) and injection.strip().lower() == "true")
    confidence = _as_float(obj.get("confidence"))
    low = confidence < cfg.agent_min_confidence
    if low:
        notes.append(f"confidence {confidence:.2f} is below {cfg.agent_min_confidence:.2f}")
    return Verdict(verdict, reason=reason, missing=missing, evidence=evidence, injection_seen=injection,
                   confidence=confidence, provider=provider, notes=notes, low_confidence=low)


class _Run:
    def __init__(self, cfg, reporter, llm, toolbox, allowed, evidence_ok):
        self.cfg, self.reporter, self.llm, self.toolbox = cfg, reporter, llm, toolbox
        self.allowed, self.evidence_ok = allowed, evidence_ok
        self.messages: list[dict] = []
        self.steps = 0
        self.start = time.monotonic()

    # ---- logging

    def log(self, text: str) -> None:
        self.reporter.agent_log(text, self.cfg.agent_log_chars)

    def add(self, message: dict) -> None:
        self.messages.append(message)
        role = message.get("role", "?")
        parts = [f"--- {role}" + (f" ({message['tool_call_id']})" if message.get("tool_call_id") else "")]
        if message.get("content"):
            parts.append(_short(message["content"]))
        for call in message.get("tool_calls") or []:
            fn = call.get("function") or {}
            parts.append(f"tool call {fn.get('name')} {_short(json.dumps(tool_args(call)), 500)}")
        self.log("\n".join(parts))

    def out_of_budget(self) -> bool:
        return (self.steps >= self.cfg.agent_max_steps
                or time.monotonic() - self.start >= self.cfg.agent_max_seconds)

    def provider(self) -> str:
        return getattr(self.llm, "last_provider", "") or ""

    def done(self, obj) -> Verdict:
        v = check_verdict(self.cfg, obj, self.allowed, self.evidence_ok, self.provider())
        self.log(f"--- verdict {v.verdict} (confidence {v.confidence:.2f}, injection_seen {v.injection_seen})"
                 + (f"; notes: {'; '.join(v.notes)}" if v.notes else ""))
        return v

    def run_tool(self, name: str, args: dict) -> str:
        self.steps += 1
        result = self.toolbox.call(name, args)
        return untrusted_block(f"tool {name}", "\n" + result + "\n")

    # ---- AGENT_MODE=tools

    def tools_mode(self) -> Verdict:
        specs = self.toolbox.specs()
        nudged = False
        while not self.out_of_budget():
            reply = self.llm.chat(self.messages, tools=specs)
            self.add(reply)
            calls = reply.get("tool_calls") or []
            if not calls:
                obj = parse_json(reply.get("content"))
                if obj and "verdict" in obj:
                    return self.done(obj)
                if nudged:
                    break
                nudged = True
                self.add({"role": "user", "content": "Use a tool, or call submit_verdict with your verdict."})
                continue
            for call in calls:
                name = (call.get("function") or {}).get("name", "")
                args = tool_args(call)
                if name == "submit_verdict":
                    return self.done(args)
            for call in calls:
                name = (call.get("function") or {}).get("name", "")
                if self.out_of_budget():
                    content = "refused: the lookup limit is reached; submit your verdict"
                else:
                    content = self.run_tool(name, tool_args(call))
                self.add({"role": "tool", "tool_call_id": call.get("id", ""), "content": content})
        return self.final(tools=[s for s in specs if s["function"]["name"] == "submit_verdict"])

    # ---- AGENT_MODE=text

    def text_mode(self) -> Verdict:
        bad = 0
        while not self.out_of_budget():
            reply = self.llm.chat(self.messages)
            content = reply.get("content") or ""
            self.add({"role": "assistant", "content": content})
            obj = parse_json(content)
            name = obj.get("tool") if isinstance(obj, dict) else None
            args = obj.get("args") if isinstance(obj, dict) else None
            if not isinstance(args, dict):
                args = {}
            if name == "submit_verdict":
                return self.done(args)
            if not isinstance(name, str) or not name:
                if isinstance(obj, dict) and "verdict" in obj:
                    return self.done(obj)
                bad += 1
                if bad > 1:
                    break
                self.add({"role": "user", "content": 'Reply with exactly one JSON block: {"tool": "<name>", '
                                                     '"args": {...}}, or the submit_verdict block.'})
                continue
            self.add({"role": "user", "content": f"Result of {name}:\n" + self.run_tool(name, args)})
        return self.final(tools=None)

    # ---- the last ask at the limit

    def final(self, tools) -> Verdict:
        self.log(f"--- limit reached after {self.steps} tool call(s)")
        self.add({"role": "user", "content": FINAL_ASK})
        reply = self.llm.chat(self.messages, tools=tools) if tools else self.llm.chat(self.messages)
        self.add(reply if tools else {"role": "assistant", "content": reply.get("content") or ""})
        for call in reply.get("tool_calls") or []:
            if (call.get("function") or {}).get("name") == "submit_verdict":
                return self.done(tool_args(call))
        obj = parse_json(reply.get("content"))
        if isinstance(obj, dict) and obj.get("tool") == "submit_verdict" and isinstance(obj.get("args"), dict):
            obj = obj["args"]
        if isinstance(obj, dict) and "verdict" in obj:
            return self.done(obj)
        return Verdict("unclear", reason="The AI gave no verdict within the lookup limits.",
                       provider=self.provider(), notes=["no verdict after the final ask"])

    # ---- AGENT_MODE=off

    def off_mode(self) -> Verdict:
        obj = self.llm.ask_json(self.messages)
        self.log("--- assistant (json)\n" + _short(json.dumps(obj) if obj is not None else "(no JSON)"))
        if obj is None:
            return Verdict("unclear", reason="The AI's reply had no readable JSON verdict.",
                           provider=self.provider(), notes=["no JSON in the reply, even after one retry"])
        return self.done(obj)


def investigate(cfg, reporter, llm, toolbox, question: str, git_facts: str, untrusted: dict,
                allowed: list[str], evidence_ok) -> Verdict:
    mode = (cfg.agent_mode or "tools").lower()
    try:
        run = _Run(cfg, reporter, llm, toolbox, allowed, evidence_ok)
        steps = 0 if mode == "off" else cfg.agent_max_steps
        system = build_system_prompt(question, git_facts, untrusted, steps)
        if mode == "off":
            first = ("Answer from the facts above; there are no tools in this run. Reply with your verdict as one "
                     'JSON object only: {"verdict": "...", "reason": "...", "missing": ["..."], "evidence": '
                     '[{"claim": "...", "file": "path/from/repo/root", "line": 12}], "injection_seen": false, '
                     '"confidence": 0.9}. Allowed verdicts: ' + ", ".join(allowed) + ".")
        elif mode == "text":
            system += "\n\n" + _fill(_read_prompt("text_mode.txt"),
                                     {"MAX_STEPS": steps, "TOOLS": toolbox.text_mode_help()}).strip()
            first = "Investigate as needed. Reply with one JSON block per message."
        else:
            first = "Investigate as needed, then call submit_verdict. Allowed verdicts: " + ", ".join(allowed) + "."
        run.add({"role": "system", "content": system})
        run.add({"role": "user", "content": first})
        if mode == "off":
            return run.off_mode()
        if mode == "text":
            return run.text_mode()
        return run.tools_mode()
    except Exception as exc:  # LLM down, bad output, a bug: never break the check
        reason = f"The AI check could not finish: {type(exc).__name__}: {exc}"
        try:
            reporter.agent_log(f"--- error: {reason}", cfg.agent_log_chars)
        except Exception:
            pass
        provider = getattr(llm, "last_provider", "") or ""
        return Verdict("unclear", reason=reason[:500], provider=provider, notes=[reason[:500]])
