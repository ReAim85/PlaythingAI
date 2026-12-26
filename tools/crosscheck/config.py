"""Every setting Master reads, from environment variables (a Chainguard check's `vars`, or the shell when run locally).

One place, so the other modules never call os.environ themselves. Defaults make Master run with nothing configured:
the git checks work, and the LLM parts report "skipped: no LLM configured".
"""

import os
import re
from dataclasses import dataclass, field


def _str(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


def _int(name: str, default: int) -> int:
    try:
        return int(_str(name) or default)
    except ValueError:
        return default


def _float(name: str, default: float) -> float:
    try:
        return float(_str(name) or default)
    except ValueError:
        return default


def _bool(name: str, default: bool) -> bool:
    value = _str(name).lower()
    if not value:
        return default
    return value in ("1", "true", "yes", "on")


def _list(name: str, default: list[str]) -> list[str]:
    value = _str(name)
    if not value:
        return list(default)
    return [part.strip() for part in value.split(",") if part.strip()]


# Lines that say nothing on their own: matching them would flag code everywhere (section 3C of the plan).
DEFAULT_TRIVIAL_LINES = [
    r"^\s*$",                      # blank
    r"^\s*[\[\](){}<>;,.:]*\s*$",  # lone brackets, braces, punctuation
    r"^\s*(else|try|finally|do|pass|break|continue|return|end|fi|done|esac)\s*[:;{]?\s*$",
    r"^\s*(\}\s*else\s*\{|\}\s*\)|\)\s*;?)\s*$",
    r"^\s*(#|//|/\*|\*/|\*|--)\s*$",  # empty comment markers
]

# Files never sent to the LLM and never searched for undo/regression findings.
DEFAULT_DIFF_EXCLUDE = [
    "*.lock", "package-lock.json", "yarn.lock", "pnpm-lock.yaml", "poetry.lock", "Cargo.lock", "go.sum",
    "*.min.js", "*.min.css", "*.map", "dist/*", "build/*", "vendor/*", "node_modules/*",
    "*.png", "*.jpg", "*.jpeg", "*.gif", "*.ico", "*.pdf", "*.svg",
]

DEFAULT_COMMIT_PREFIXES = {
    "fix": "bug fix",
    "bugfix": "bug fix",
    "feat": "feature",
    "feature": "feature",
    "patch": "patch",
    "hotfix": "patch",
}


@dataclass
class Config:
    # --- LLM (section 4) ---
    llm_base_url: str = ""
    llm_model: str = ""
    llm_api_key: str = ""            # only used outside Checks; inside, the stored secret adds the header
    llm_timeout: int = 60
    llm_max_input_chars: int = 60000
    llm_json_mode: bool = False      # send response_format json_object
    llm_fallback_base_url: str = ""
    llm_fallback_model: str = ""
    llm_fallback_api_key: str = ""
    llm_connect_timeout: int = 10    # seconds before switching to the fallback

    # --- Agent loop (section 5) ---
    agent_mode: str = "tools"        # tools | text | off
    agent_max_steps: int = 10
    agent_max_seconds: int = 180
    agent_min_confidence: float = 0.7
    agent_log_chars: int = 200000
    agent_gh: bool = False           # owner allows the read-only gh tool
    tool_output_chars: int = 8000
    tool_timeout: int = 20

    # --- Tickets (section 6) ---
    ticket_source: str = "none"      # jira | github | file | none
    ticket_pattern: str = r"[A-Z][A-Z0-9]+-\d+"
    ticket_dir: str = "tickets"
    jira_cloud_id: str = ""
    jira_site: str = ""              # e.g. your-team.atlassian.net, only for links in the summary
    jira_ac_field: str = ""          # custom field id holding acceptance criteria; empty = description
    jira_api_token: str = ""         # only used outside Checks

    # --- What blocks a merge ---
    ticket_check_mode: str = "fail"  # fail | warn: what a not_done / partly_done verdict does
    no_ticket_key_mode: str = "warn" # fail | warn | skip: PR title without a ticket key (warn: an unseen repo passes)
    regression_mode: str = "fail"    # fail | warn: what a not_intended verdict does

    # --- Scope ---
    max_open_prs: int = 30
    skip_drafts: bool = True
    trivial_lines: list[str] = field(default_factory=lambda: list(DEFAULT_TRIVIAL_LINES))
    diff_exclude: list[str] = field(default_factory=lambda: list(DEFAULT_DIFF_EXCLUDE))
    commit_prefixes: dict[str, str] = field(default_factory=lambda: dict(DEFAULT_COMMIT_PREFIXES))
    min_block_lines: int = 2         # regression check: smallest block of non-trivial lines that counts

    # --- Environment overrides (mostly for local runs and tests) ---
    github_repo: str = ""            # OWNER/REPO; default from `git remote get-url origin`
    github_token: str = ""           # optional; public repos need none
    github_api_url: str = "https://api.github.com"
    base_revision: str = ""          # default: $CHAINGUARD_BASE_REVISION
    pr_head: str = ""                # default: HEAD^2, else found by tree match
    pr_number: int = 0               # optional: the PR under test, when it can't be found from the API
    cache_dir: str = ""              # default: <tmp>/master-crosscheck

    def has_llm(self) -> bool:
        return bool(self.llm_base_url and self.llm_model)

    def trivial_res(self) -> list[re.Pattern]:
        return [re.compile(p) for p in self.trivial_lines]


def load() -> Config:
    prefixes = dict(DEFAULT_COMMIT_PREFIXES)
    # COMMIT_PREFIXES="fix=bug fix,feat=feature,chore=skip"
    for pair in _list("COMMIT_PREFIXES", []):
        if "=" in pair:
            key, value = pair.split("=", 1)
            prefixes[key.strip().lower()] = value.strip()
    return Config(
        llm_base_url=_str("LLM_BASE_URL").rstrip("/"),
        llm_model=_str("LLM_MODEL"),
        llm_api_key=_str("LLM_API_KEY"),
        llm_timeout=_int("LLM_TIMEOUT", 60),
        llm_max_input_chars=_int("LLM_MAX_INPUT_CHARS", 60000),
        llm_json_mode=_bool("LLM_JSON_MODE", False),
        llm_fallback_base_url=_str("LLM_FALLBACK_BASE_URL").rstrip("/"),
        llm_fallback_model=_str("LLM_FALLBACK_MODEL"),
        llm_fallback_api_key=_str("LLM_FALLBACK_API_KEY"),
        llm_connect_timeout=_int("LLM_CONNECT_TIMEOUT", 10),
        agent_mode=(_str("AGENT_MODE", "tools").lower() or "tools"),
        agent_max_steps=_int("AGENT_MAX_STEPS", 10),
        agent_max_seconds=_int("AGENT_MAX_SECONDS", 180),
        agent_min_confidence=_float("AGENT_MIN_CONFIDENCE", 0.7),
        agent_log_chars=_int("AGENT_LOG_CHARS", 200000),
        agent_gh=_bool("AGENT_GH", False),
        tool_output_chars=_int("TOOL_OUTPUT_CHARS", 8000),
        tool_timeout=_int("TOOL_TIMEOUT", 20),
        ticket_source=(_str("TICKET_SOURCE", "none").lower() or "none"),
        ticket_pattern=_str("TICKET_PATTERN") or r"[A-Z][A-Z0-9]+-\d+",
        ticket_dir=_str("TICKET_DIR", "tickets") or "tickets",
        jira_cloud_id=_str("JIRA_CLOUD_ID"),
        jira_site=_str("JIRA_SITE"),
        jira_ac_field=_str("JIRA_AC_FIELD"),
        jira_api_token=_str("JIRA_API_TOKEN"),
        ticket_check_mode=(_str("TICKET_CHECK_MODE", "fail").lower() or "fail"),
        no_ticket_key_mode=(_str("NO_TICKET_KEY_MODE", "warn").lower() or "warn"),
        regression_mode=(_str("REGRESSION_MODE", "fail").lower() or "fail"),
        max_open_prs=_int("MAX_OPEN_PRS", 30),
        skip_drafts=_bool("SKIP_DRAFTS", True),
        trivial_lines=DEFAULT_TRIVIAL_LINES + _list("TRIVIAL_LINES_EXTRA", []),
        diff_exclude=_list("DIFF_EXCLUDE", DEFAULT_DIFF_EXCLUDE),
        commit_prefixes=prefixes,
        min_block_lines=_int("MIN_BLOCK_LINES", 2),
        github_repo=_str("GITHUB_REPO"),
        github_token=_str("GITHUB_TOKEN"),
        github_api_url=(_str("GITHUB_API_URL") or "https://api.github.com").rstrip("/"),
        base_revision=_str("BASE_REVISION") or _str("CHAINGUARD_BASE_REVISION"),
        pr_head=_str("PR_HEAD"),
        pr_number=_int("PR_NUMBER", 0),
        cache_dir=_str("MASTER_CACHE_DIR"),
    )
