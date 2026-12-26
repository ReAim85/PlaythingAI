"""Checks 2-4 (plan sections 3C, 3D, 3E): undo, future conflict and merge order against every other open PR.

Everything here is about someone else's PR, so every finding is a warning. The trial merges are computed once per
pair and shared by the three parts.
"""

import re

import gitfacts
from gitfacts import GitError, MergeResult, commit_tree, diff_hunks, is_ancestor, is_trivial, merge_tree

ALL_PARTS = frozenset({"undo", "conflicts", "order"})
_TITLES = {"undo": "Undo check", "conflicts": "Future conflict check", "order": "Merge order check"}


class _Trials:
    """Memoised trial merges and trial merge commits for one run."""

    def __init__(self):
        self._merges: dict = {}
        self._commits: dict = {}

    def merge(self, a: str, b: str) -> MergeResult:
        if (a, b) not in self._merges:
            self._merges[(a, b)] = merge_tree(a, b)
        return self._merges[(a, b)]

    def commit(self, tree: str, parents: list[str]) -> str:
        key = (tree, tuple(parents))
        if key not in self._commits:
            self._commits[key] = commit_tree(tree, parents)
        return self._commits[key]

    def landed(self, onto: str, other: str) -> tuple[MergeResult, str | None]:
        """Merge `other` onto `onto`: the result and, when clean, a commit holding it."""
        result = self.merge(onto, other)
        return result, (self.commit(result.tree, [onto, other]) if result.clean else None)


def _cell(text) -> str:
    return str(text).replace("|", "\\|").replace("\n", " ")


def _table(rows: list[tuple]) -> str:
    lines = ["| PR | File | Lines | Finding |", "|---|---|---|---|"]
    lines += ["| " + " | ".join(_cell(c) for c in row) + " |" for row in rows]
    return "\n".join(lines)


def _ranges(numbers: list[int]) -> list[tuple[int, int]]:
    out: list[tuple[int, int]] = []
    for n in sorted(set(numbers)):
        if out and n == out[-1][1] + 1:
            out[-1] = (out[-1][0], n)
        else:
            out.append((n, n))
    return out


def _span(a: int, b: int) -> str:
    return str(a) if a == b else f"{a}-{b}"


def _lines(a: int, b: int) -> str:
    return f"line {a}" if a == b else f"lines {a}-{b}"


def _map_new_to_old(hunks: list, n: int) -> int:
    """Line n of the new side of `hunks` (one file's -U0 diff) as a line of the old side."""
    offset = 0
    for h in sorted(hunks, key=lambda h: h.new_start):
        if h.new_count > 0 and n < h.new_start or h.new_count == 0 and n <= h.new_start:
            break
        if h.new_count > 0 and n < h.new_start + h.new_count:
            if h.old_count == 0:
                return max(h.old_start, 1)
            return h.old_start + min(n - h.new_start, h.old_count - 1)
        old_after = h.old_start + (h.old_count if h.old_count else 1)
        new_after = h.new_start + (h.new_count if h.new_count else 1)
        offset = old_after - new_after
    return max(n + offset, 1)


def _first_marker_line(tree: str, path: str) -> int:
    try:
        text = gitfacts.git(["cat-file", "-p", f"{tree}:{path}"])
    except GitError:
        return 0
    for i, line in enumerate(text.splitlines(), 1):
        if line.startswith("<<<<<<<"):
            return i
    return 0


def _ticket_key(title: str, cfg) -> str:
    try:
        m = re.search(cfg.ticket_pattern, title or "")
    except re.error:
        return ""
    return m.group(0) if m else ""


def _name(pr) -> str:
    return f"#{pr.number}" if pr and pr.number else "this PR"


class _Run:
    def __init__(self, facts, reporter, parts):
        self.f = facts
        self.r = reporter
        self.cfg = facts.cfg
        self.parts = parts
        self.trivial = self.cfg.trivial_res()
        self.exclude = list(self.cfg.diff_exclude)
        self.t = _Trials()
        self.rows = {part: [] for part in parts}
        self.p = facts.pr_head
        self.me = _name(facts.this_pr)
        self._p_on_base = None

    # ---- shared ----

    def p_on_base(self) -> tuple[MergeResult, str | None]:
        """This PR merged onto base. Reuses HEAD when HEAD already is exactly that (inside Checks)."""
        if self._p_on_base is None:
            result = self.t.merge(self.f.base, self.p)
            commit = None
            if result.clean:
                head_tree = gitfacts.rev(f"{self.f.head}^{{tree}}")
                commit = self.f.head if head_tree == result.tree else self.t.commit(result.tree, [self.f.base, self.p])
            self._p_on_base = (result, commit)
        return self._p_on_base

    # ---- undo (3C) ----

    def undo(self, q_pr, q: str) -> None:
        base = self.f.base
        t_q, c_q = self.t.landed(base, q)
        if not c_q:
            self.rows["undo"].append((f"#{q_pr.number}", "", "", "skipped: does not merge cleanly onto base"))
            return
        t_qp, c_qp = self.t.landed(c_q, self.p)
        if not c_qp:
            self.rows["undo"].append((f"#{q_pr.number}", "", "", f"skipped: {self.me} conflicts with it"))
            return

        q_added: dict[str, set[int]] = {}
        for h in diff_hunks(base, c_q, exclude=self.exclude):
            if h.path and h.new_count:
                q_added.setdefault(h.path, set()).update(range(h.new_start, h.new_start + h.new_count))
        if not q_added:
            return

        key = _ticket_key(q_pr.title, self.cfg)
        head_maps: dict[str, list] = {}
        for h in diff_hunks(c_q, c_qp, paths=sorted(q_added), exclude=self.exclude):
            path = h.old_path or h.path
            added = q_added.get(path)
            if not added or not h.old_count:
                continue
            hit = [h.old_start + i for i, text in enumerate(h.removed)
                   if h.old_start + i in added and not is_trivial(text, self.trivial)]
            if not hit:
                continue
            line = 0
            if h.path:  # the file still exists: point at the change in the code under test
                if path not in head_maps:
                    head_maps[path] = diff_hunks(self.f.head, c_qp, paths=[path])
                line = _map_new_to_old(head_maps[path], max(h.new_start, 1))
            for start, end in _ranges(hit):
                where = f"{_lines(start, end)} of {path} once #{q_pr.number} is merged"
                message = f"This removes code that #{q_pr.number} adds" + (f" ({key})" if key else "") + f": {where}."
                self.r.warning(message, file=path, line=line)
                self.rows["undo"].append((f"#{q_pr.number}", path, _span(start, end), "removes code it adds"))

    # ---- conflicts (3D) ----

    def conflicts(self, q_pr, q: str) -> None:
        result = self.t.merge(self.f.head, q)
        if result.clean:
            return
        for path in result.conflict_files:
            line = _first_marker_line(result.tree, path)
            self.r.warning(f"Conflicts with #{q_pr.number} in this file. Whoever merges second will need to fix it.",
                           file=path, line=line)
            self.rows["conflicts"].append((f"#{q_pr.number}", path, line or "", "conflict"))

    # ---- order (3E) ----

    def _carried_code(self, q: str) -> list[tuple[str, int, int]]:
        """Blocks (at least cfg.min_block_lines consecutive non-trivial lines) this PR adds that Q also adds and
        base's version of the file doesn't have: (path, first line, last line) in the code under test."""
        base = self.f.base
        mb_q = gitfacts.merge_base(base, q) or base
        q_lines: dict[str, set[str]] = {}
        for h in diff_hunks(mb_q, q, exclude=self.exclude):
            if h.path:
                q_lines.setdefault(h.path, set()).update(t for t in h.added if not is_trivial(t, self.trivial))
        found: list[tuple[str, int, int]] = []
        if not any(q_lines.values()):
            return found
        base_files: dict[str, set[str]] = {}
        head_maps: dict[str, list] = {}
        need = max(self.cfg.min_block_lines, 1)
        for h in diff_hunks(self.f.merge_base, self.p, paths=sorted(q_lines), exclude=self.exclude):
            wanted = q_lines.get(h.path)
            if not wanted:
                continue
            if h.path not in base_files:
                try:
                    base_files[h.path] = set(gitfacts.git(["cat-file", "-p", f"{base}:{h.path}"]).splitlines())
                except GitError:
                    base_files[h.path] = set()
            run: list[int] = []
            for i, text in enumerate(h.added + [None]):  # None ends the last run
                if text is not None and text in wanted and text not in base_files[h.path] \
                        and not is_trivial(text, self.trivial):
                    run.append(h.new_start + i)
                    continue
                if len(run) >= need:
                    if h.path not in head_maps:
                        head_maps[h.path] = diff_hunks(self.f.head, self.p, paths=[h.path])
                    m = head_maps[h.path]
                    found.append((h.path, _map_new_to_old(m, run[0]), _map_new_to_old(m, run[-1])))
                run = []
        return found

    def _order(self, first, second, first_name: str, second_name: str) -> str:
        """Trial-merge `first` then `second` onto base: '' when clean, else what conflicts."""
        base = self.f.base
        if first == self.p:
            t1, c1 = self.p_on_base()
        else:
            t1, c1 = self.t.landed(base, first)
        if not c1:
            return f"{first_name} conflicts with base in " + ", ".join(t1.conflict_files)
        t2 = self.t.merge(c1, second)  # when c1 is HEAD this is the conflict check's merge, memoised
        return "" if t2.clean else "conflicts in " + ", ".join(t2.conflict_files)

    def order(self, q_pr, q: str) -> None:
        qn = f"#{q_pr.number}"
        base = self.f.base
        built_on = not is_ancestor(q, base) and is_ancestor(q, self.p)
        # Q built on top of this PR: Q's diff naturally holds this PR's lines, so that's no copy.
        q_on_top = not is_ancestor(self.p, base) and is_ancestor(self.p, q)
        carried = [] if built_on or q_on_top else self._carried_code(q)
        q_first = self._order(q, self.p, qn, self.me)
        p_first = self._order(self.p, q, self.me, qn)
        orders = (f"Order {qn} -> {self.me} " + (q_first or "merges clean") + "; "
                  f"{self.me} -> {qn} " + (p_first or "merges clean") + ".")
        if built_on:
            self.r.warning(f"Merge {qn} first: this PR is built on top of it. {orders}")
            self.rows["order"].append((qn, "", "", f"merge {qn} first (built on top of it). {orders}"))
        elif carried:
            for path, first, last in carried:
                self.r.warning(f"This PR contains code that {qn} adds ({_lines(first, last)}). "
                               f"Merge {qn} first, or drop the copy.", file=path, line=first, end_line=last)
                self.rows["order"].append((qn, path, _span(first, last), f"contains code {qn} adds. {orders}"))
        elif q_on_top:
            self.rows["order"].append((qn, "", "", f"{qn} is built on top of this PR: merge this PR first. {orders}"))
        elif not q_first and p_first:
            self.r.warning(f"Merge {qn} before this PR. {orders}")
            self.rows["order"].append((qn, "", "", f"merge {qn} first. {orders}"))
        elif q_first and not p_first:
            self.r.warning(f"Merge this PR before {qn}. {orders}")
            self.rows["order"].append((qn, "", "", f"merge {self.me} first. {orders}"))
        elif q_first and p_first:
            self.rows["order"].append((qn, "", "", f"both orders conflict. {orders}"))

    # ---- driver ----

    def go(self) -> None:
        f = self.f
        if not f.pr_list_available or not f.others:
            why = ("Open PR list unavailable: cross-PR checks skipped." if not f.pr_list_available
                   else "No other open PRs into this base branch: nothing to compare.")
            if not f.pr_list_available:
                reason = gitfacts.PR_LIST_PROBLEM or "unknown reason"
                self.r.warning(f"open PR list unavailable ({reason}), cross-PR checks skipped")
            for part in sorted(self.parts):
                self.r.section(f"#### {_TITLES[part]}\n\n{why}")
            return
        skipped = []
        for q_pr in f.others:
            q = q_pr.head_sha
            self.r.log(f"comparing with #{q_pr.number} ({q[:12]})")
            try:
                if q == self.p:
                    raise ValueError("same head commit as this PR")
                for part in ("undo", "conflicts", "order"):
                    if part in self.parts:
                        getattr(self, part)(q_pr, q)
            except Exception as e:  # never fail on our own errors
                reason = f"{type(e).__name__}: {e}"[:300]
                self.r.warning(f"skipped #{q_pr.number}: {reason}")
                skipped.append(f"#{q_pr.number} ({reason})")
        compared = ", ".join(f"#{p.number}" for p in f.others)
        for part in ("undo", "conflicts", "order"):
            if part not in self.parts:
                continue
            rows = self.rows[part]
            body = f"#### {_TITLES[part]}\n\nCompared {self.me} with {compared}.\n\n"
            body += _table(rows) if rows else "No findings."
            if skipped:
                body += "\n\nSkipped: " + "; ".join(skipped)
            self.r.section(body)


def run(facts, reporter, parts=ALL_PARTS) -> None:
    """Checks 2-4 against every other open PR in facts.others. Every finding is a warning."""
    parts = set(parts) & ALL_PARTS
    _Run(facts, reporter, parts).go()
