"""Ticket sources (plan section 6): find the ticket key in a PR title and fetch the ticket.

fetch() dispatches on cfg.ticket_source (jira | github | file). Every failure is a TicketError with a plain reason
that never contains a token, so callers can put it in a warning as is.
"""

import json
import re
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Optional

USER_AGENT = "master-crosscheck"
TIMEOUT = 20

_AC_RE = re.compile(r"acceptance\s+criteria", re.IGNORECASE)
_HEADING_RE = re.compile(r"^\s{0,3}(#{1,6})\s+")
_GITHUB_REF_RE = re.compile(r"#(\d+)\b")


@dataclass
class Ticket:
    key: str
    summary: str
    description: str
    acceptance: str
    type: str
    status: str
    url: str


class TicketError(Exception):
    pass


def find_key(title: str, cfg) -> Optional[str]:
    """First match of cfg.ticket_pattern in the title; for the github source also "#12"."""
    match = re.search(cfg.ticket_pattern, title or "")
    if match:
        return match.group(0)
    if cfg.ticket_source == "github":
        match = _GITHUB_REF_RE.search(title or "")
        if match:
            return f"#{match.group(1)}"
    return None


def fetch(key: str, cfg, reporter) -> Ticket:
    source = cfg.ticket_source
    if source == "jira":
        from . import jira as module
    elif source == "github":
        from . import github as module
    elif source == "file":
        from . import file as module
    else:
        raise TicketError("ticket source is none")
    if reporter is not None:
        reporter.log(f"fetching ticket {key} from {source}")
    return module.fetch(key, cfg)


def ticket_type(key: str, cfg, reporter) -> Optional[str]:
    """The ticket's type ("Bug", "Story", ...), or None when it can't be fetched. Never raises."""
    try:
        return fetch(key, cfg, reporter).type
    except Exception:
        return None


# ---- shared by the sources ----

def get_json(url: str, headers: dict, what: str, not_found: str = ""):
    """GET a JSON document. Errors become TicketError naming `what` (e.g. "Jira"), never the headers."""
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json", **headers})
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
            body = response.read()
    except urllib.error.HTTPError as exc:
        exc.close()
        if exc.code == 404 and not_found:
            raise TicketError(not_found) from None
        raise TicketError(f"{what} returned HTTP {exc.code}") from None
    except urllib.error.URLError as exc:
        raise TicketError(f"{what} unreachable: {exc.reason}") from None
    except (OSError, ValueError) as exc:   # timeouts, bad URLs
        raise TicketError(f"{what} request failed: {type(exc).__name__}") from None
    try:
        return json.loads(body.decode("utf-8", errors="replace"))
    except ValueError:
        raise TicketError(f"{what} returned invalid JSON") from None


def acceptance_section(text: str) -> Optional[str]:
    """Text under an "acceptance criteria" heading, up to the next heading of the same or higher level.

    Headings are Markdown "#" lines. If no heading matches, a plain line containing "acceptance criteria" (e.g.
    "**Acceptance criteria:**") starts the section, which then runs to the next heading of any level.
    Returns None when nothing matches or the section is empty.
    """
    lines = (text or "").splitlines()
    start, level = None, 7
    for i, line in enumerate(lines):
        heading = _HEADING_RE.match(line)
        if heading and _AC_RE.search(line):
            start, level = i, len(heading.group(1))
            break
    if start is None:
        for i, line in enumerate(lines):
            if _AC_RE.search(line):
                start = i
                break
    if start is None:
        return None
    collected = []
    if level == 7:
        # "Acceptance criteria: it must ..." on one line: keep what follows the colon.
        rest = _AC_RE.split(lines[start], 1)[1].lstrip("*_: \t")
        if rest:
            collected.append(rest)
    for line in lines[start + 1:]:
        heading = _HEADING_RE.match(line)
        if heading and len(heading.group(1)) <= level:
            break
        collected.append(line)
    section = "\n".join(collected).strip()
    return section or None
