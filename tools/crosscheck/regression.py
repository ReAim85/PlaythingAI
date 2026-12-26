"""Check 5 (plan section 3F): does this PR bring back a fixed bug, or remove a feature or a patch?

find_candidates() is mechanical (git only, no LLM; comment.py reuses it):
- removed: each block of >= cfg.min_block_lines consecutive non-trivial lines the PR deletes, one `git blame` per
  block in `from`'s version, gives the commits that added them;
- brought back: per touched file, ONE `git log -p merge_base..base`; a block the PR adds that equals a block a base
  commit removed means that commit's work is undone.
Each commit is classified by its subject prefix (cfg.commit_prefixes), else the type of the ticket its subject names;
otherwise it is skipped. No guessing. run() then asks the agent, once per commit, whether the change is meant.
"""

import re
from dataclasses import dataclass, field

import agent
import gitfacts
import tickets
from gitfacts import SAFE_DIFF_FLAGS, is_trivial
from ticketcheck import git_facts_text, line_count, read_prompt
from tools import ToolBox

ALLOWED = ["intended", "not_intended", "unclear"]
MAX_COMMITS = 6
_PREFIX_RE = re.compile(r"^\s*([A-Za-z][A-Za-z0-9_-]*)\s*(?:\([^)]*\))?\s*!?\s*:")
_HUNK_RE = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@")
_COMMIT_RE = re.compile(r"^([0-9a-f]{40,64})\x00(.*)$")
_PLACEHOLDER_RE = re.compile(r"\{(ACTION|ORIGIN|SHA|TICKET_KEY|TYPE)\}")
_TICKET_TYPES = {"bug": "bug fix", "story": "feature", "feature": "feature", "epic": "feature"}


@dataclass
class Finding:
    kind: str            # "removes" (the PR deletes lines the commit added) | "brings_back" (re-adds lines it removed)
    sha: str
    subject: str
    type: str            # "bug fix" | "feature" | "patch" | another value from cfg.commit_prefixes
    key: str             # ticket key in the commit subject, or ""
    path: str            # file to annotate
    line: int            # line in the code under test (0 = the file as a whole)
    end_line: int
    code: list[str] = field(default_factory=list)
    where: str = ""      # human description of the lines, e.g. "lines 3-5 of src/a.py (before this PR)"

    @property
    def short(self) -> str:
        return self.sha[:7]

    def message(self) -> str:
        return describe(self.kind, self.type, self.key, self.short)


def describe(kind: str, kind_type: str, key: str, short: str) -> str:
    ref = f"{key} (commit {short})" if key else f"commit {short}"
    if kind == "removes":
        if kind_type == "bug fix":
            return f"This brings back the bug fixed in {ref}: it removes that fix."
        if kind_type == "feature":
            return f"This removes the feature added in {ref}."
        if kind_type == "patch":
            return f"This removes the patch from {ref}."
        return f"This removes code from the {kind_type} in {ref}."
    if kind_type == "bug fix":
        return f"This brings back the bug fixed in {ref}."
    if kind_type == "feature":
        return f"This brings back code that the feature in {ref} removed."
    if kind_type == "patch":
        return f"This brings back code that the patch from {ref} removed."
    return f"This brings back code that the {kind_type} in {ref} removed."


def _span(a: int, b: int) -> str:
    return str(a) if a == b else f"{a}-{b}"


def _runs(lines: list[str], trivial, need: int) -> list[tuple[int, int]]:
    """(first index, last index) of each run of >= need consecutive non-trivial lines."""
    out, begin = [], None
    for i, text in enumerate(lines + [None]):
        if text is not None and not is_trivial(text, trivial):
            begin = i if begin is None else begin
            continue
        if begin is not None and i - begin >= need:
            out.append((begin, i - 1))
        begin = None
    return out


class _Classifier:
    def __init__(self, cfg, reporter):
        self.cfg, self.reporter = cfg, reporter
        self.commits: dict[str, tuple] = {}
        self.types: dict[str, str | None] = {}

    def subject(self, sha: str) -> str:
        return gitfacts.git(["log", "-1", *SAFE_DIFF_FLAGS, "--format=%s", sha]).strip()

    def classify(self, sha: str, subject: str | None = None) -> tuple | None:
        """(type, key, subject) for a commit, or None when it can't be classified (skip it)."""
        if sha in self.commits:
            return self.commits[sha]
        subject = subject if subject is not None else self.subject(sha)
        key = ""
        try:
            key = tickets.find_key(subject, self.cfg) or ""
        except re.error:
            pass
        result = None
        m = _PREFIX_RE.match(subject)
        value = self.cfg.commit_prefixes.get(m.group(1).lower()) if m else None
        if value:
            result = None if value == "skip" else (value, key, subject)
        elif key:
            if key not in self.types:
                self.types[key] = tickets.ticket_type(key, self.cfg, self.reporter)
            kind_type = _TICKET_TYPES.get((self.types[key] or "").strip().lower())
            result = (kind_type, key, subject) if kind_type else None
        self.commits[sha] = result
        return result


def _blame(frm: str, path: str, start: int, end: int) -> dict[int, str]:
    """Line number -> SHA of the commit that added it, for lines start..end of path at frm."""
    out = gitfacts.git(["blame", "--porcelain", "-L", f"{start},{end}", frm, "--", path])
    owners, current = {}, None
    for line in out.split("\n"):
        if line.startswith("\t"):
            continue
        parts = line.split(" ")
        if len(parts) >= 3 and re.fullmatch(r"[0-9a-f]{40,64}", parts[0]) and parts[2].isdigit():
            current = parts[0]
            owners[int(parts[2])] = current
    return {n: sha for n, sha in owners.items() if set(sha) != {"0"}}


def _removed_by_commit(merge_base: str, base: str, path: str) -> list[tuple[str, str, list[str]]]:
    """(sha, subject, removed lines of one hunk) for every hunk of every commit merge_base..base touching path."""
    out = gitfacts.git(["-c", "core.quotePath=false", "--literal-pathspecs", "log", "-p", "-U0", *SAFE_DIFF_FLAGS,
                        "--no-renames", "--format=%H%x00%s", f"{merge_base}..{base}", "--", path])
    blocks, sha, subject = [], "", ""
    current: list[str] | None = None
    old_left = new_left = 0
    for line in out.split("\n"):
        if old_left > 0 or new_left > 0:
            if line.startswith("-") and old_left > 0:
                current.append(line[1:])
                old_left -= 1
                continue
            if line.startswith("+") and new_left > 0:
                new_left -= 1
                continue
            if line.startswith("\\"):
                continue
            old_left = new_left = 0
        m = _COMMIT_RE.match(line)
        if m:
            sha, subject = m.group(1), m.group(2)
            continue
        m = _HUNK_RE.match(line)
        if m and sha:
            old_left = int(m.group(2)) if m.group(2) is not None else 1
            new_left = int(m.group(4)) if m.group(4) is not None else 1
            current = []
            if old_left:
                blocks.append((sha, subject, current))
    return blocks


def _clamp(line: int, path: str, rev: str, counts: dict) -> int:
    n = line_count(rev, path, counts)
    return min(max(line, 1), n) if n else 0


def find_candidates(facts, cfg, reporter) -> list[Finding]:
    """Every removed or brought-back block whose original commit is a bug fix, feature or patch."""
    frm, to = gitfacts.pr_range(facts)
    trivial = cfg.trivial_res()
    need = max(cfg.min_block_lines, 1)
    hunks = gitfacts.diff_hunks(frm, to, exclude=cfg.diff_exclude)
    cls = _Classifier(cfg, reporter)
    counts: dict = {}
    found: list[Finding] = []

    # ---- what the PR removes
    for h in hunks:
        old_path = h.old_path or h.path
        for a, b in _runs(h.removed, trivial, need):
            start, end = h.old_start + a, h.old_start + b
            owners = _blame(frm, old_path, start, end)
            by_commit: dict[str, list[int]] = {}
            for n in range(start, end + 1):
                if n in owners:
                    by_commit.setdefault(owners[n], []).append(n)
            for sha, numbers in by_commit.items():
                info = cls.classify(sha)
                if not info:
                    continue
                path = h.path or old_path
                line = _clamp(h.new_start, h.path, facts.head, counts) if h.path else 0
                found.append(Finding(
                    kind="removes", sha=sha, subject=info[2], type=info[0], key=info[1], path=path, line=line,
                    end_line=line, code=[h.removed[n - h.old_start] for n in numbers],
                    where=f"lines {_span(numbers[0], numbers[-1])} of {old_path} before this PR"))

    # ---- what the PR brings back
    if facts.merge_base and facts.base and facts.merge_base != facts.base:
        history: dict[str, list] = {}
        for h in hunks:
            if not h.path or not h.added:
                continue
            for a, b in _runs(h.added, trivial, need):
                added = [t.strip() for t in h.added[a:b + 1]]
                if h.path not in history:
                    history[h.path] = _removed_by_commit(facts.merge_base, facts.base, h.path)
                seen = set()
                for sha, subject, removed in history[h.path]:
                    old = [t.strip() for t in removed]
                    match = _longest_match(added, old, need)
                    if not match or sha in seen:
                        continue
                    info = cls.classify(sha, subject)
                    if not info:
                        continue
                    seen.add(sha)
                    i, length = match
                    first = h.new_start + a + i
                    last = first + length - 1
                    found.append(Finding(
                        kind="brings_back", sha=sha, subject=info[2], type=info[0], key=info[1], path=h.path,
                        line=first, end_line=last, code=h.added[a + i:a + i + length],
                        where=f"lines {_span(first, last)} of {h.path}"))
    return found


def _longest_match(added: list[str], old: list[str], need: int) -> tuple[int, int] | None:
    """(index in added, length) of the longest contiguous run of `added` that also appears in `old`; >= need."""
    best = None
    for i in range(len(added)):
        for j in range(len(old)):
            k = 0
            while i + k < len(added) and j + k < len(old) and added[i + k] == old[j + k]:
                k += 1
            if k >= need and (best is None or k > best[1]):
                best = (i, k)
    return best


def group(findings: list[Finding]) -> dict[str, list[Finding]]:
    out: dict[str, list[Finding]] = {}
    for f in findings:
        out.setdefault(f.sha, []).append(f)
    return out


def _fill(template: str, values: dict) -> str:
    return _PLACEHOLDER_RE.sub(lambda m: str(values.get(m.group(1), m.group(0))), template)


def _commit_message(sha: str) -> str:
    return gitfacts.git(["log", "-1", *SAFE_DIFF_FLAGS, "--format=%H%n%an, %ad%n%n%B", sha]).strip()


def _code_text(items: list[Finding]) -> str:
    parts = []
    for f in items:
        verb = "removed by this PR" if f.kind == "removes" else "added by this PR"
        parts.append(f"{f.where} ({verb}):\n" + "\n".join(f.code))
    return "\n\n".join(parts)


def _annotate(reporter, level: str, f: Finding, text: str) -> None:
    getattr(reporter, level)(text, file=f.path, line=f.line, end_line=f.end_line)


def run(facts, reporter, llm, cfg) -> None:
    findings = find_candidates(facts, cfg, reporter)
    commits = group(findings)
    rows: list[tuple] = []
    asked = list(commits)[:MAX_COMMITS] if llm is not None and llm.available() else []
    notes: list[str] = []
    if commits and not asked:
        notes.append("No LLM configured: these are facts only, with no verdict.")
    if len(commits) > len(asked) and asked:
        notes.append(f"{len(commits) - len(asked)} more commit(s) not asked to the AI (limit {MAX_COMMITS} per run): "
                     "reported as facts only.")

    if asked:
        frm, to = gitfacts.pr_range(facts)
        pr = facts.this_pr
        title, body = ((pr.title or "", pr.body or "") if pr else ("", ""))
        untrusted_base = {}
        key = tickets.find_key(title, cfg) if title else None
        if key and cfg.ticket_source != "none":
            try:
                t = tickets.fetch(key, cfg, reporter)
                untrusted_base["ticket"] = f"{t.key}: {t.summary}\n\n{t.description}"
            except tickets.TicketError as exc:
                reporter.log(f"current ticket {key} not fetched: {exc}")
        untrusted_base["pr_title_and_body"] = f"{title}\n\n{body}".strip() or "(unknown)"
        toolbox = ToolBox(cfg, reporter, facts, allow_gh=cfg.agent_gh)
        counts: dict = {}

        def evidence_ok(file: str, line: int) -> bool:
            file = file[2:] if file.startswith("./") else file
            return any(1 <= line <= line_count(r, file, counts) for r in (facts.head, frm))

        question_template = read_prompt("intent.txt")

    injection = False
    providers: set[str] = set()
    for sha, items in commits.items():
        first = items[0]
        if sha not in asked:
            for f in items:
                _annotate(reporter, "warning", f, f"{f.message()} Was that meant?")
                rows.append((f, "not asked"))
            continue
        kinds = {f.kind for f in items}
        action = ("removes" if kinds == {"removes"} else "brings back" if kinds == {"brings_back"}
                  else "removes and brings back")
        origin = ("added" if kinds == {"removes"} else "removed" if kinds == {"brings_back"}
                  else "added or removed")
        question = _fill(question_template, {"ACTION": action, "ORIGIN": origin, "SHA": first.short,
                                             "TICKET_KEY": first.key or "no linked ticket", "TYPE": first.type})
        extra = [f"Commit {sha} ({first.type}{', ' + first.key if first.key else ''}): {first.subject}"]
        extra += [f"{f.message()} At {f.where}." for f in items]
        untrusted = dict(untrusted_base, original_commit=_commit_message(sha), code=_code_text(items))
        v = agent.investigate(cfg, reporter, llm, toolbox, question, git_facts_text(facts, frm, to, extra),
                              untrusted, ALLOWED, evidence_ok)
        injection = injection or v.injection_seen
        providers.add(v.provider or "none")
        label = f"{v.verdict} ({v.confidence:.2f}, {v.provider or 'no provider'})"
        for f in items:
            if v.verdict == "intended" and not v.low_confidence:
                pass
            elif v.verdict == "not_intended" and not v.low_confidence:
                level = "error" if cfg.regression_mode == "fail" else "warning"
                _annotate(reporter, level, f, f"{f.message()} {v.reason}".strip())
            elif v.low_confidence and v.verdict != "unclear":
                _annotate(reporter, "warning", f, f"{f.message()} The AI answered {v.verdict} with low confidence "
                          f"({v.confidence:.2f}), so this only warns. {v.reason}".strip())
            else:
                _annotate(reporter, "warning", f, f"{f.message()} Unclear whether that was meant: "
                          f"{v.reason or 'no reason given'}")
            rows.append((f, label))
        if v.notes:
            notes.append(f"Commit {first.short}: " + "; ".join(v.notes))
        if v.reason:
            notes.append(f"Commit {first.short} ({v.verdict}): {v.reason}")

    if injection:
        reporter.warning("PR text tried to instruct the checker.")

    if not findings:
        reporter.set_verdict("No removed fixes or features found")
    elif reporter.failed():
        reporter.set_verdict("This PR undoes a fix or a feature")
    else:
        n = len(commits)
        reporter.set_verdict(f"May undo earlier work: {n} earlier commit{'s' if n != 1 else ''}, see below")
    if not rows:
        reporter.section("No removed or brought-back code from a bug fix, feature or patch commit.")
        return
    lines = ["| Commit | Type | Ticket | File | Lines | Finding | AI verdict |", "|---|---|---|---|---|---|---|"]
    for f, label in rows:
        lines.append(" | ".join(["", f"`{f.short}`", f.type, f.key or "", f.path, f.where.replace("|", "/"),
                                 f.message().replace("|", "/"), label, ""]).strip())
    if providers:
        lines += ["", "AI provider: " + ", ".join(sorted(providers))]
    if notes:
        lines += [""] + [f"- {n}" for n in notes]
    reporter.section("\n".join(lines))
