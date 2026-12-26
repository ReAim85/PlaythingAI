"""Check 1 (plan section 3B): does this PR do what its ticket asks?

Mechanical: the ticket key from the PR title, the ticket fetch, the diff. The agent (section 5) decides whether the
diff covers the ticket; its evidence must point at lines this PR adds or changes.
"""

import os

import agent
import gitfacts
import tickets
from tools import ToolBox

PROMPT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "prompts")
ALLOWED = ["done", "partly_done", "not_done", "unclear"]
EVIDENCE_TOLERANCE = 2   # lines around a changed hunk that still count as "inside the PR's lines"


def read_prompt(name: str) -> str:
    with open(os.path.join(PROMPT_DIR, name), encoding="utf-8") as fh:
        return fh.read().strip()


def line_count(rev: str, path: str, cache: dict) -> int:
    """Number of lines of path at rev; 0 when the file doesn't exist there."""
    path = (path or "").strip()
    if path.startswith("./"):
        path = path[2:]
    if (rev, path) not in cache:
        proc = gitfacts.git_run(["cat-file", "-p", f"{rev}:{path}"]) if path and not path.startswith("/") else None
        cache[(rev, path)] = len(proc.stdout.splitlines()) if proc is not None and proc.returncode == 0 else 0
    return cache[(rev, path)]


def git_facts_text(facts, frm: str, to: str, extra: list[str]) -> str:
    pr = facts.this_pr
    lines = [
        f"- Base (latest target branch): {facts.base}",
        f"- Code under test (HEAD): {facts.head}",
        f"- PR head: {facts.pr_head}",
        f"- Merge base: {facts.merge_base}",
        f"- This PR's changes are the diff {frm[:12]}..{to[:12]}",
        f"- This PR: {('#%d' % pr.number) if pr and pr.number else 'number unknown'}",
    ]
    return "\n".join(lines + [f"- {e}" for e in extra])


def _ticket_md(ticket) -> str:
    rows = ["| Ticket | Type | Status | Summary |", "|---|---|---|---|"]
    key = f"[{ticket.key}]({ticket.url})" if ticket.url else ticket.key
    rows.append(f"| {key} | {ticket.type or '?'} | {ticket.status or '?'} | {ticket.summary.replace('|', '/')} |")
    return "\n".join(rows)


def _ticket_text(ticket) -> str:
    parts = [f"{ticket.key}: {ticket.summary}", f"Type: {ticket.type or 'unknown'}"]
    if ticket.acceptance and ticket.acceptance.strip() != ticket.description.strip():
        parts.append("Acceptance criteria:\n" + ticket.acceptance)
    parts.append("Description:\n" + (ticket.description or "(none)"))
    return "\n\n".join(parts)


def _skip(reporter, level: str, message: str, verdict: str) -> None:
    getattr(reporter, level)(message)
    reporter.set_verdict(verdict)


def run(facts, reporter, llm, cfg) -> None:
    if cfg.ticket_source == "none":
        _skip(reporter, "notice", "Ticket check skipped: TICKET_SOURCE is none", "skipped: TICKET_SOURCE is none")
        return

    pr = facts.this_pr
    title = (pr.title if pr else "") or ""
    body = (pr.body if pr else "") or ""
    if not title.strip():
        _skip(reporter, "warning", "PR title unknown, skipped", "skipped: PR title unknown")
        return

    key = tickets.find_key(title, cfg)
    if not key:
        message = "PR title has no ticket key (expected something like PROJ-45)"
        mode = cfg.no_ticket_key_mode
        level = "error" if mode == "fail" else "notice" if mode == "skip" else "warning"
        _skip(reporter, level, message, "No ticket key in the PR title")
        return

    try:
        ticket = tickets.fetch(key, cfg, reporter)
    except tickets.TicketError as exc:
        _skip(reporter, "warning", f"Ticket {key} could not be fetched, skipped: {exc}", f"skipped: ticket {key} "
              "could not be fetched")
        return

    if llm is None or not llm.available():
        reporter.notice(f"Ticket check skipped: no LLM configured (ticket {ticket.key} found)")
        reporter.set_verdict("skipped: no LLM configured")
        reporter.section(_ticket_md(ticket))
        return

    frm, to = gitfacts.pr_range(facts)
    diff, skipped = gitfacts.diff_text(frm, to, cfg.diff_exclude, cfg.llm_max_input_chars)
    hunks = gitfacts.diff_hunks(frm, to)
    ranges: dict[str, list[tuple[int, int]]] = {}
    for h in hunks:
        if h.path:
            last = h.new_start + max(h.new_count, 1) - 1
            ranges.setdefault(h.path, []).append((h.new_start - EVIDENCE_TOLERANCE, last + EVIDENCE_TOLERANCE))
    counts: dict = {}

    def evidence_ok(file: str, line: int) -> bool:
        file = file[2:] if file.startswith("./") else file
        if line < 1 or line > line_count(facts.head, file, counts):
            return False
        return any(lo <= line <= hi for lo, hi in ranges.get(file, []))

    changed = sorted(ranges)
    extra = [f"Ticket key from the PR title: {key}",
             "Files this PR changes: " + (", ".join(changed[:50]) or "none")]
    if skipped:
        extra.append("Files left out of the diff below (excluded or too big): " + ", ".join(skipped[:50]))
    toolbox = ToolBox(cfg, reporter, facts, allow_gh=cfg.agent_gh)
    v = agent.investigate(cfg, reporter, llm, toolbox, read_prompt("ticket.txt"),
                          git_facts_text(facts, frm, to, extra),
                          {"ticket": _ticket_text(ticket), "pr_title_and_body": f"{title}\n\n{body}".strip(),
                           "diff": diff},
                          ALLOWED, evidence_ok)

    # Where to point findings that have no line of their own: the PR's first changed line.
    first = next((h for h in hunks if h.path), None)
    where = {"file": first.path, "line": max(first.new_start, 1)} if first else {}

    if v.injection_seen:
        reporter.warning("PR text tried to instruct the checker.")

    tk = ticket.key
    if v.low_confidence and v.verdict != "unclear":
        reporter.warning(f"Ticket {tk}: the AI answered {v.verdict} with low confidence ({v.confidence:.2f}), so "
                         f"this only warns. {v.reason}".strip(), **where)
        reporter.set_verdict(f"Unsure whether this PR does ticket {tk}")
    elif v.verdict == "done":
        reporter.set_verdict(f"This PR does what ticket {tk} asks")
    elif v.verdict in ("partly_done", "not_done"):
        report = reporter.error if cfg.ticket_check_mode == "fail" else reporter.warning
        what = "only partly done" if v.verdict == "partly_done" else "not done"
        for item in v.missing or [v.reason or "the AI listed no missing item"]:
            report(f"Ticket {tk} is {what}: not covered: {item}", **where)
        reporter.set_verdict(f"Ticket {tk} is {what}")
    else:
        reporter.warning(f"Ticket check unclear for {tk}: {v.reason or 'no reason given'}", **where)
        reporter.set_verdict(f"Unclear whether this PR does ticket {tk}")

    lines = [_ticket_md(ticket), "",
             f"AI verdict: **{v.verdict}** (confidence {v.confidence:.2f}); provider: {v.provider or 'none'}"]
    if v.reason:
        lines.append(f"Reason: {v.reason}")
    if v.evidence:
        lines += ["", "| Criterion | Where |", "|---|---|"]
        lines += [f"| {e['claim'].replace('|', '/') or '?'} | `{e['file']}:{e['line']}` |" for e in v.evidence]
    if v.missing and v.verdict != "done":
        lines += ["", "Not covered:"] + [f"- {m}" for m in v.missing]
    if skipped:
        lines += ["", "Not sent to the AI (excluded or too big): " + ", ".join(f"`{p}`" for p in skipped)]
    if v.notes:
        lines += ["", "Checker notes: " + "; ".join(v.notes)]
    reporter.section("\n".join(lines))
