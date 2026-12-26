"""Master: a pull request check against its ticket and every other open pull request.

    python3 tools/crosscheck/main.py <command> [--allow-gh]

Commands:
    ticket      check 1: does this PR do what its ticket asks?            (blocking, configurable)
    cross-pr    checks 2-4: undo, future conflicts, merge order          (advisory)
    undo | conflicts | order   one part of cross-pr on its own
    regression  check 5: brings back a fixed bug, or removes a feature?   (blocking, configurable)
    comment     one PR comment with every finding (needs a GitHub token)
    facts       print what Master found out about this PR and the others

Never fails because of its own problems: an internal error becomes a warning and exit code 0.
"""

import os
import shutil
import subprocess
import sys
import traceback

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import config  # noqa: E402
import gitfacts  # noqa: E402
from report import Reporter  # noqa: E402

COMMANDS = ("ticket", "cross-pr", "undo", "conflicts", "order", "regression", "comment", "facts")
AGENT_COMMANDS = ("ticket", "regression")


def _gh_login() -> str | None:
    """The logged-in gh user, or None when gh is missing or logged out."""
    if not shutil.which("gh"):
        return None
    try:
        if subprocess.run(["gh", "auth", "status"], capture_output=True, timeout=20).returncode != 0:
            return None
        out = subprocess.run(["gh", "api", "user", "--jq", ".login"], capture_output=True, text=True, timeout=20)
        return out.stdout.strip() or "unknown"
    except (OSError, subprocess.SubprocessError):
        return None


def decide_gh(cfg, reporter, command: str, allow_flag: bool, facts) -> None:
    """Whether the agent may use the read-only gh tool (plan section 5, "How asking works").

    Checks: only when the owner set AGENT_GH=on. A terminal: ask once for this run (or --allow-gh).
    No keyboard (hook, pipe): only AGENT_GH or --allow-gh, never ask.
    """
    if command not in AGENT_COMMANDS:
        cfg.agent_gh = False
        return
    if cfg.agent_gh or allow_flag:
        cfg.agent_gh = True
        return
    if facts is None or facts.in_checks or not facts.slug or not sys.stdin.isatty():
        return
    login = _gh_login()
    if not login:
        return
    answer = input(f"gh is logged in as {login}. Let the AI run read-only gh commands on {facts.slug} "
                   f"for this run? [y/N] ").strip().lower()
    cfg.agent_gh = answer == "y"
    reporter.log("gh tool " + ("allowed for this run" if cfg.agent_gh else "not allowed"))


def apply_pr_text(facts) -> None:
    """PR_TITLE / PR_BODY (a check's vars bound to the pull request context) beat the GitHub API's copy."""
    title = os.environ.get("PR_TITLE", "").strip()
    body = os.environ.get("PR_BODY", "")
    if not title and not body.strip():
        return
    if facts.this_pr is None:
        facts.this_pr = gitfacts.PullRequest(number=facts.cfg.pr_number, head_sha=facts.pr_head)
    if title:
        facts.this_pr.title = title
    if body.strip():
        facts.this_pr.body = body


def _this_pr(pr) -> str:
    if pr is None:
        return "not found"
    return (f"#{pr.number} " if pr.number else "number unknown, ") + (pr.title or "(no title)")


def facts_summary(facts) -> str:
    lines = [
        "| Fact | Value |", "|---|---|",
        f"| Repository | {facts.slug or 'unknown'} |",
        f"| Base | `{facts.base[:12]}` |",
        f"| Code under test | `{facts.head[:12]}` |",
        f"| PR head | `{facts.pr_head[:12]}` |",
        f"| Merge base | `{facts.merge_base[:12]}` |",
        f"| This PR | {_this_pr(facts.this_pr)} |",
        f"| Open PR list | {'available' if facts.pr_list_available else 'unavailable'} |",
        f"| Other open PRs checked | {', '.join('#%d' % p.number for p in facts.others) or 'none'} |",
    ]
    return "\n".join(lines)


def run(command: str, allow_gh: bool = False) -> int:
    cfg = config.load()
    reporter = Reporter(command)
    facts = None
    try:
        facts = gitfacts.gather(cfg, reporter)
        apply_pr_text(facts)
        try:  # on GitHub, where findings without a file are shown: the first file this PR changes
            changed = gitfacts.changed_files(*gitfacts.pr_range(facts)) if facts.in_checks else []
            reporter.default_file = next((p for p in changed if not gitfacts.excluded(p, cfg.diff_exclude)),
                                         changed[0] if changed else "")
        except Exception:
            reporter.default_file = ""
        decide_gh(cfg, reporter, command, allow_gh, facts)

        if command == "facts":
            reporter.set_verdict("Facts gathered")
            reporter.section(facts_summary(facts))
        elif command in ("cross-pr", "undo", "conflicts", "order"):
            import crosspr
            parts = {"undo", "conflicts", "order"} if command == "cross-pr" else {command}
            crosspr.run(facts, reporter, parts=parts)
        else:
            import llm as llm_module
            llm = llm_module.LLM(cfg, reporter)
            if command == "ticket":
                import ticketcheck
                ticketcheck.run(facts, reporter, llm, cfg)
            elif command == "regression":
                import regression
                regression.run(facts, reporter, llm, cfg)
            elif command == "comment":
                import comment
                comment.run(facts, reporter, llm, cfg)
    except Exception as exc:  # never fail a PR because of Master's own error
        reporter.log("internal error:\n" + traceback.format_exc())
        # Drop any half-made errors: a crash must not block the merge.
        reporter.annotations = [a for a in reporter.annotations if a.level != "error"]
        reporter.warning(f"Master hit an internal error and skipped this check: {type(exc).__name__}: {exc}")
        reporter.set_verdict("Skipped: internal error (see the log)")
    return reporter.finish()


def main(argv: list[str]) -> int:
    args = [a for a in argv if not a.startswith("--")]
    flags = {a for a in argv if a.startswith("--")}
    if len(args) != 1 or args[0] not in COMMANDS or flags - {"--allow-gh"}:
        print(__doc__, file=sys.stderr)
        return 2
    return run(args[0], allow_gh="--allow-gh" in flags)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
