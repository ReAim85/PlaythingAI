"""Tickets as Markdown files in the repo: <repo root>/<cfg.ticket_dir>/<KEY>.md.

Optional front matter between "---" lines (type, status, summary as "key: value").
"""

import os
import re

from . import Ticket, TicketError, acceptance_section

_KEY_RE = re.compile(r"^#?[A-Za-z0-9_-]+$")


def fetch(key: str, cfg) -> Ticket:
    if not _KEY_RE.match(key or ""):
        raise TicketError(f"ticket key {key!r} has characters a file name can't use")
    name = key.lstrip("#")
    root = getattr(cfg, "repo_root", "") or _repo_root()
    folder = os.path.realpath(os.path.join(root, cfg.ticket_dir))
    path = os.path.realpath(os.path.join(folder, name + ".md"))
    if os.path.dirname(path) != folder:   # a symlink pointing out of the ticket folder
        raise TicketError(f"ticket file for {key} is outside {cfg.ticket_dir}/")
    try:
        with open(path, encoding="utf-8", errors="replace") as fh:
            text = fh.read()
    except FileNotFoundError:
        raise TicketError(f"ticket {key} not found ({cfg.ticket_dir}/{name}.md)") from None
    except OSError as exc:
        raise TicketError(f"cannot read {cfg.ticket_dir}/{name}.md: {exc.strerror}") from None

    meta, body = _front_matter(text)
    body = body.strip()
    summary = meta.get("summary", "")
    if not summary:
        heading = re.search(r"^# +(.+?)\s*$", body, re.MULTILINE)
        summary = heading.group(1) if heading else key
    return Ticket(
        key=key,
        summary=summary,
        description=body,
        acceptance=acceptance_section(body) or body,
        type=meta.get("type", ""),
        status=meta.get("status", ""),
        url="",
    )


def _front_matter(text: str) -> tuple[dict, str]:
    lines = text.lstrip("﻿").splitlines()
    if not lines or lines[0].strip() != "---":
        return {}, text
    for end in range(1, len(lines)):
        if lines[end].strip() == "---":
            meta = {}
            for line in lines[1:end]:
                if ":" in line:
                    k, v = line.split(":", 1)
                    meta[k.strip().lower()] = v.strip().strip("\"'")
            return meta, "\n".join(lines[end + 1:])
    return {}, text   # no closing line: not front matter


def _repo_root() -> str:
    try:
        import gitfacts
        return gitfacts.repo_root()
    except Exception:
        raise TicketError("cannot find the repository root") from None
