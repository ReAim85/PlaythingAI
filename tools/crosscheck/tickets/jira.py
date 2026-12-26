"""Jira Cloud through api.atlassian.com (plan section 6).

One fixed path, /rest/api/3/search/jql, with the key in the query, so a Chainguard stored secret (which matches an
exact path) can add the Bearer header. Outside Checks, cfg.jira_api_token adds it here.
"""

import re
import urllib.parse

from . import Ticket, TicketError, acceptance_section, get_json

JIRA_API_BASE = "https://api.atlassian.com"   # tests point cfg.jira_api_base at a local server

_INLINE = {"text", "hardBreak", "mention", "emoji", "inlineCard", "date", "status", "placeholder", "mediaInline"}


def fetch(key: str, cfg) -> Ticket:
    if not cfg.jira_cloud_id:
        raise TicketError("JIRA_CLOUD_ID is not set")
    base = (getattr(cfg, "jira_api_base", "") or JIRA_API_BASE).rstrip("/")
    fields = "summary,description,issuetype,status"
    if cfg.jira_ac_field:
        fields += "," + cfg.jira_ac_field
    url = (f"{base}/ex/jira/{urllib.parse.quote(cfg.jira_cloud_id, safe='')}/rest/api/3/search/jql"
           f"?jql={urllib.parse.quote('key=' + key, safe='')}&fields={urllib.parse.quote(fields, safe=',')}")
    headers = {"Authorization": f"Bearer {cfg.jira_api_token}"} if cfg.jira_api_token else {}
    data = get_json(url, headers, "Jira")

    issues = data.get("issues") if isinstance(data, dict) else None
    if not issues:
        raise TicketError(f"ticket {key} not found")
    issue = issues[0]
    f = issue.get("fields") or {}
    description = adf_to_text(f.get("description"))
    acceptance = adf_to_text(f.get(cfg.jira_ac_field)) if cfg.jira_ac_field else ""
    if not acceptance:
        acceptance = acceptance_section(description) or description
    real_key = issue.get("key") or key
    return Ticket(
        key=real_key,
        summary=f.get("summary") or "",
        description=description,
        acceptance=acceptance,
        type=(f.get("issuetype") or {}).get("name") or "",
        status=(f.get("status") or {}).get("name") or "",
        url=f"https://{cfg.jira_site}/browse/{real_key}" if cfg.jira_site else "",
    )


# ---- Atlassian Document Format -> plain text ----

def adf_to_text(value) -> str:
    """Flatten an ADF document (or a plain string / list of them) to readable text. Headings become "#" lines."""
    if value is None:
        return ""
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, list):
        return "\n".join(t for t in (adf_to_text(v) for v in value) if t)
    if isinstance(value, dict):
        text = "\n".join(_block(value))
        return re.sub(r"\n{3,}", "\n\n", text).strip()
    return str(value)


def _children(node: dict) -> list:
    content = node.get("content")
    return content if isinstance(content, list) else []


def _container(children: list, blank: bool) -> list[str]:
    """Blocks one after another (a blank line between them when `blank`); runs of inline nodes form one line."""
    blocks: list[list[str]] = []
    inline = ""
    for child in children:
        if not isinstance(child, dict):
            continue
        if child.get("type") in _INLINE:
            inline += _inline(child)
            continue
        if inline.strip():
            blocks.append(inline.strip().split("\n"))
        inline = ""
        lines = _block(child)
        if lines:
            blocks.append(lines)
    if inline.strip():
        blocks.append(inline.strip().split("\n"))
    out: list[str] = []
    for lines in blocks:
        if out and blank:
            out.append("")
        out.extend(lines)
    return out


def _list(node: dict, marker) -> list[str]:
    out = []
    for i, item in enumerate(c for c in _children(node) if isinstance(c, dict)):
        lines = _container(_children(item), blank=False) or [""]
        prefix = marker(i, item)
        out.append(prefix + lines[0])
        out.extend(" " * len(prefix) + line if line else "" for line in lines[1:])
    return out


def _block(node: dict) -> list[str]:
    kind = node.get("type")
    attrs = node.get("attrs") or {}
    children = _children(node)
    if kind in _INLINE:
        text = _inline(node).strip()
        return text.split("\n") if text else []
    if kind == "paragraph":
        text = "".join(_inline(c) for c in children if isinstance(c, dict)).strip()
        return text.split("\n") if text else []
    if kind == "heading":
        text = " ".join("".join(_inline(c) for c in children if isinstance(c, dict)).split())
        level = attrs.get("level") if isinstance(attrs.get("level"), int) else 1
        return [f"{'#' * max(1, min(level, 6))} {text}"] if text else []
    if kind == "bulletList":
        return _list(node, lambda i, item: "- ")
    if kind == "orderedList":
        start = attrs.get("order") if isinstance(attrs.get("order"), int) else 1
        return _list(node, lambda i, item: f"{start + i}. ")
    if kind == "taskList":
        return _list(node, lambda i, item: "- [x] " if (item.get("attrs") or {}).get("state") == "DONE" else "- [ ] ")
    if kind == "codeBlock":
        code = "".join(_inline(c) for c in children if isinstance(c, dict))
        return ["```", *code.rstrip("\n").split("\n"), "```"]
    if kind == "table":
        rows = []
        for row in children:
            if not isinstance(row, dict):
                continue
            cells = [" ".join(l for l in _container(_children(cell), blank=False) if l)
                     for cell in _children(row) if isinstance(cell, dict)]
            if any(cells):
                rows.append(" | ".join(cells))
        return rows
    if kind == "rule":
        return []
    # doc, blockquote, panel, expand, tableCell, unknown nodes: recurse into content
    return _container(children, blank=True)


def _inline(node: dict) -> str:
    kind = node.get("type")
    attrs = node.get("attrs") or {}
    if kind == "text":
        return str(node.get("text") or "")
    if kind == "hardBreak":
        return "\n"
    if kind == "mention":
        return str(attrs.get("text") or "")
    if kind == "emoji":
        return str(attrs.get("text") or attrs.get("shortName") or "")
    if kind == "inlineCard":
        return str(attrs.get("url") or "")
    if kind == "status":
        return str(attrs.get("text") or "")
    if "text" in node:
        return str(node.get("text") or "")
    return "".join(_inline(c) for c in _children(node) if isinstance(c, dict))
