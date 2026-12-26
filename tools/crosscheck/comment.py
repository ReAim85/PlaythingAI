"""The optional PR comment (plan section 3G): every finding in one comment, edited on each push.

It holds a GitHub token, so it NEVER runs the agent or the LLM (plan section 5, "How the tools are kept safe"):
only the mechanical findings go in. Advisory: every problem is a warning, and the check itself never fails.
"""

import json
import urllib.error
import urllib.request

import crosspr
import regression
import tickets
from report import Reporter

MARKER = "<!-- master-crosscheck -->"
TIMEOUT = 20


def _where(a) -> str:
    if not a.file:
        return ""
    return f"`{a.file}:{a.line}` " if a.line else f"`{a.file}` "


def build_body(facts, cross: list, regressions: list, key: str | None, problems: list[str]) -> str:
    pr = facts.this_pr
    lines = [MARKER, f"### Master: findings for #{pr.number}", ""]
    if key:
        lines.append(f"**Ticket:** `{key}` found in the PR title.")
    else:
        lines.append("**Ticket:** the PR title has no ticket key (expected something like PROJ-45).")
    lines += ["", "#### Other open pull requests", ""]
    lines += [f"- {_where(a)}{a.message}" for a in cross] or ["No findings."]
    lines += ["", "#### Earlier fixes and features (facts only, no AI verdict)", ""]
    lines += [f"- `{f.path}{':' + str(f.line) if f.line else ''}` {f.message()} Was that meant?"
              for f in regressions] or ["No findings."]
    if problems:
        lines += ["", "_Not complete: " + "; ".join(problems) + "._"]
    lines += ["", f"_Advisory. Updated for commit `{facts.head[:12]}`; this comment is edited on every push._"]
    return "\n".join(lines)


class _GitHub:
    def __init__(self, cfg):
        self.api = cfg.github_api_url.rstrip("/")
        self.headers = {"Accept": "application/vnd.github+json", "User-Agent": "master-crosscheck",
                        "Authorization": f"Bearer {cfg.github_token}", "Content-Type": "application/json"}

    def call(self, method: str, path: str, body: dict | None = None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(self.api + path, data=data, headers=self.headers, method=method)
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            raw = resp.read()
        return json.loads(raw.decode("utf-8")) if raw.strip() else None


def _http_reason(exc: Exception) -> str:
    if isinstance(exc, urllib.error.HTTPError):
        exc.close()
        return f"HTTP {exc.code}"
    return f"{type(exc).__name__}: {exc}"[:200]


def run(facts, reporter, llm, cfg) -> None:
    del llm  # never used here: this check holds a token, so no model ever sees its input
    if not cfg.github_token:
        reporter.notice("Comment skipped: no GitHub token (the comment check needs a GitHub identity)")
        reporter.set_verdict("skipped: no GitHub token (the comment check needs a GitHub identity)")
        return
    pr = facts.this_pr
    if not facts.slug or not pr or not pr.number:
        reporter.warning("Comment skipped: " + ("the repository OWNER/REPO is unknown" if not facts.slug
                                                 else "this PR's number is unknown (set PR_NUMBER)"))
        reporter.set_verdict("skipped: nowhere to comment")
        return

    problems: list[str] = []
    cross_reporter = Reporter("cross-pr", out=reporter.out)
    try:
        crosspr.run(facts, cross_reporter)
    except Exception as exc:
        problems.append(f"cross-PR checks failed ({type(exc).__name__}: {exc})"[:200])
    cross = [a for a in cross_reporter.annotations if a.file or not a.message.startswith("skipped")]
    try:
        found = regression.find_candidates(facts, cfg, reporter)
    except Exception as exc:
        found = []
        problems.append(f"regression facts failed ({type(exc).__name__}: {exc})"[:200])
    try:
        key = tickets.find_key(pr.title or "", cfg)
    except Exception:
        key = None

    body = build_body(facts, cross, found, key, problems)
    gh = _GitHub(cfg)
    try:
        comments = gh.call("GET", f"/repos/{facts.slug}/issues/{pr.number}/comments?per_page=100") or []
        existing = next((c for c in comments if isinstance(c, dict)
                         and str(c.get("body") or "").startswith(MARKER)), None)
        if existing and existing.get("body") == body:
            action = "unchanged"
        elif existing:
            gh.call("PATCH", f"/repos/{facts.slug}/issues/comments/{existing['id']}", {"body": body})
            action = "updated"
        else:
            gh.call("POST", f"/repos/{facts.slug}/issues/{pr.number}/comments", {"body": body})
            action = "posted"
    except Exception as exc:  # a comment is advisory: never fail the check
        reporter.warning(f"Could not write the PR comment: {_http_reason(exc)}")
        reporter.set_verdict("Comment not written")
        return
    reporter.log(f"comment {action}")
    reporter.set_verdict(f"Comment {action}: {len(cross)} cross-PR and {len(found)} regression finding(s)")
    reporter.section(body.replace(MARKER, "").strip())
