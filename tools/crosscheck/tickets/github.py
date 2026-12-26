"""GitHub Issues as the ticket source: key "#12" (or "12")."""

import re

from . import Ticket, TicketError, acceptance_section, get_json

_SLUG_RE = re.compile(r"[:/]([^/:]+)/([^/]+?)(?:\.git)?/*$")
_TASK_RE = re.compile(r"^\s*[-*+]\s+\[[ xX]\]\s+\S")


def fetch(key: str, cfg) -> Ticket:
    number = key.lstrip("#")
    if not number.isdigit():
        raise TicketError(f"ticket key {key} is not a GitHub issue number")
    slug = cfg.github_repo or _origin_slug()
    if not slug:
        raise TicketError("cannot tell the GitHub repository (set GITHUB_REPO)")
    headers = {"Accept": "application/vnd.github+json"}
    if cfg.github_token:
        headers["Authorization"] = f"Bearer {cfg.github_token}"
    data = get_json(f"{cfg.github_api_url.rstrip('/')}/repos/{slug}/issues/{number}", headers, "GitHub",
                    not_found=f"ticket #{number} not found")
    if not isinstance(data, dict):
        raise TicketError("GitHub returned an unexpected response")
    body = data.get("body") or ""
    return Ticket(
        key=f"#{number}",
        summary=data.get("title") or "",
        description=body,
        acceptance=acceptance_section(body) or _task_items(body) or body,
        type=_type(data.get("labels") or []),
        status=data.get("state") or "",
        url=data.get("html_url") or "",
    )


def _type(labels: list) -> str:
    names = {(l.get("name") if isinstance(l, dict) else str(l)).lower() for l in labels}
    if "bug" in names:
        return "Bug"
    if names & {"enhancement", "feature"}:
        return "Story"
    return "Task"


def _task_items(body: str) -> str:
    """Markdown task list lines ("- [ ] ...") when the body has no acceptance criteria heading."""
    return "\n".join(line.strip() for line in body.splitlines() if _TASK_RE.match(line))


def parse_slug(url: str) -> str:
    """OWNER/REPO from https://host/OWNER/REPO(.git), git@host:OWNER/REPO.git or ssh://git@host/OWNER/REPO.git."""
    match = _SLUG_RE.search(url.strip())
    return f"{match.group(1)}/{match.group(2)}" if match else ""


def _origin_slug() -> str:
    try:
        import gitfacts
        return parse_slug(gitfacts.git(["remote", "get-url", "origin"]))
    except Exception:
        return ""
