"""How a check reports back (section 3G of the plan).

Chainguard Checks reads annotations and the summary only from the LAST 1 MiB of the log. So progress lines and the
agent's message log are printed as they happen (log(), agent_log()), and annotations plus the summary block are held
back and printed once, last, by finish().

Annotation lines: `::error file=path,line=12::message` (also ::warning, ::notice), at most 50 per check.
Summary: Markdown between `::sandbox-summary::` and `::end-sandbox-summary::`.
"""

import sys
from dataclasses import dataclass

MAX_ANNOTATIONS = 50
_SEVERITY = {"error": 0, "warning": 1, "notice": 2}


@dataclass
class Annotation:
    level: str            # error | warning | notice
    message: str
    file: str = ""        # repo-relative path
    line: int = 0
    end_line: int = 0


def _escape_message(text: str) -> str:
    # GitHub workflow-command escaping: %, CR and LF in the message.
    return text.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")


def _escape_property(text: str) -> str:
    return _escape_message(text).replace(":", "%3A").replace(",", "%2C")


class Reporter:
    def __init__(self, check_name: str, out=None):
        self.check_name = check_name
        self.out = out or sys.stdout
        self.annotations: list[Annotation] = []
        self.sections: list[str] = []
        self.verdict = ""
        self._agent_chars = 0
        # GitHub (and Chainguard Checks) only show annotations that point at a file. A finding without one (e.g.
        # "merge #4 first") is attached to this file, line 1, so it still shows on the PR. Set by main.py.
        self.default_file = ""

    # ---- printed right away ----

    def log(self, message: str) -> None:
        print(f"[{self.check_name}] {message}", file=self.out, flush=True)

    def agent_log(self, text: str, limit: int) -> None:
        """The agent's message log, capped at `limit` characters for the whole run."""
        if self._agent_chars >= limit:
            return
        room = limit - self._agent_chars
        if len(text) > room:
            text = text[:room] + f"\n[agent log cut at {limit} characters]"
        self._agent_chars += len(text)
        print(text, file=self.out, flush=True)

    # ---- held back until finish() ----

    def error(self, message: str, file: str = "", line: int = 0, end_line: int = 0) -> None:
        self.annotations.append(Annotation("error", message, file, line, end_line))

    def warning(self, message: str, file: str = "", line: int = 0, end_line: int = 0) -> None:
        self.annotations.append(Annotation("warning", message, file, line, end_line))

    def notice(self, message: str, file: str = "", line: int = 0, end_line: int = 0) -> None:
        self.annotations.append(Annotation("notice", message, file, line, end_line))

    def section(self, markdown: str) -> None:
        """A block of the summary (a heading plus a table, a list...)."""
        self.sections.append(markdown.strip())

    def set_verdict(self, text: str) -> None:
        """The one-line verdict at the top of the summary."""
        self.verdict = text

    def failed(self) -> bool:
        return any(a.level == "error" for a in self.annotations)

    def finish(self) -> int:
        """Print annotations and the summary last, and return the exit code (1 when any error was reported)."""
        unique, seen = [], set()
        for a in self.annotations:  # the same finding reported twice is shown once
            key = (a.level, a.file, a.line, a.end_line, a.message)
            if key not in seen:
                seen.add(key)
                unique.append(a)
        ordered = sorted(unique, key=lambda a: _SEVERITY.get(a.level, 3))
        shown, dropped = ordered[:MAX_ANNOTATIONS], ordered[MAX_ANNOTATIONS:]
        for a in shown:
            if not a.file and self.default_file and a.level != "notice":
                a.file, a.line = self.default_file, 1
            props = []
            if a.file:
                props.append(f"file={_escape_property(a.file)}")
                if a.line:
                    props.append(f"line={a.line}")
                    if a.end_line and a.end_line > a.line:
                        props.append(f"endLine={a.end_line}")
            head = f"::{a.level}" + (" " + ",".join(props) if props else "")
            print(f"{head}::{_escape_message(a.message)}", file=self.out)

        warnings = sum(1 for a in unique if a.level == "warning")
        if self.verdict:
            verdict = self.verdict
        elif self.failed():
            verdict = "Problems found"
        elif warnings:
            verdict = f"No blocking problems, {warnings} warning{'s' if warnings != 1 else ''}"
        else:
            verdict = "No problems found"
        body = [f"### Master · {self.check_name}", "", f"**{verdict}**"]
        if dropped:
            body += ["", f"_{len(dropped)} more findings not shown as annotations (GitHub shows at most {MAX_ANNOTATIONS})._"]
        for part in self.sections:
            body += ["", part]
        print("::sandbox-summary::", file=self.out)
        print("\n".join(body), file=self.out)
        print("::end-sandbox-summary::", file=self.out, flush=True)
        return 1 if self.failed() else 0
