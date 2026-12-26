"""Git helpers, the open pull request list, trial merges and diffs (plan section 3A).

Every git call goes through git(): a list of arguments, no shell, a clean environment. See docs/architecture.md for
the interface of each function.
"""

import email.utils
import fnmatch
import json
import os
import re
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Optional

# git sees no user config (no aliases, no external diff or pager programs), never prompts, never opens a pager.
_CLEAN_ENV = {
    "PATH": os.environ.get("PATH", "/usr/local/bin:/usr/bin:/bin"),
    "HOME": os.environ.get("HOME", "/tmp"),
    "LANG": "C.UTF-8",
    "GIT_CONFIG_NOSYSTEM": "1",
    "GIT_CONFIG_GLOBAL": os.devnull,
    "GIT_TERMINAL_PROMPT": "0",
    "GIT_PAGER": "cat",
    "PAGER": "cat",
    # commit-tree needs an identity; trial merge commits never leave the machine.
    "GIT_AUTHOR_NAME": "master",
    "GIT_AUTHOR_EMAIL": "master@localhost",
    "GIT_COMMITTER_NAME": "master",
    "GIT_COMMITTER_EMAIL": "master@localhost",
}

# Added to every diff, log and show so no repository setting can run an external program.
SAFE_DIFF_FLAGS = ["--no-ext-diff", "--no-textconv", "--no-color"]


# Why the open PR list is missing this run (empty when it isn't). Logged here; only the cross-PR check, which
# needs the list, turns it into a warning, so the ticket and regression checks don't repeat it.
PR_LIST_PROBLEM = ""


def _pr_list_unavailable(reporter, reason: str) -> None:
    global PR_LIST_PROBLEM
    PR_LIST_PROBLEM = reason
    reporter.log(f"open PR list unavailable ({reason})")


class GitError(Exception):
    def __init__(self, args: list[str], code: int, stderr: str):
        super().__init__(f"git {' '.join(args)} failed ({code}): {stderr.strip()[:500]}")
        self.code = code
        self.stderr = stderr


def git_env() -> dict:
    return dict(_CLEAN_ENV)


def git(args: list[str], check: bool = True, input: Optional[str] = None, timeout: int = 120,
        cwd: Optional[str] = None) -> str:
    """Run git with a list of arguments and return stdout. Raises GitError on a non-zero exit when check is set."""
    proc = subprocess.run(
        ["git", *args], input=input, capture_output=True, text=True, encoding="utf-8", errors="replace",
        env=git_env(), timeout=timeout, cwd=cwd, shell=False,
    )
    if check and proc.returncode != 0:
        raise GitError(args, proc.returncode, proc.stderr)
    return proc.stdout


def git_run(args: list[str], input: Optional[str] = None, timeout: int = 120,
            cwd: Optional[str] = None) -> subprocess.CompletedProcess:
    """Like git() but returns the whole result (exit code, stdout, stderr) and never raises on exit code."""
    return subprocess.run(
        ["git", *args], input=input, capture_output=True, text=True, encoding="utf-8", errors="replace",
        env=git_env(), timeout=timeout, cwd=cwd, shell=False,
    )


def git_ok(args: list[str], cwd: Optional[str] = None) -> bool:
    return git_run(args, cwd=cwd).returncode == 0


def rev(ref: str, cwd: Optional[str] = None) -> Optional[str]:
    """Full SHA of a commit (or of the tree, for refs ending in ^{tree}), or None if it doesn't resolve."""
    if not ref or ref.startswith("-"):
        return None
    target = ref if ref.endswith("}") else f"{ref}^{{commit}}"
    proc = git_run(["rev-parse", "--verify", "--quiet", target], cwd=cwd)
    return proc.stdout.strip() if proc.returncode == 0 and proc.stdout.strip() else None


def repo_root(cwd: Optional[str] = None) -> str:
    return git(["rev-parse", "--show-toplevel"], cwd=cwd).strip()


def is_trivial(line: str, patterns) -> bool:
    return any(p.search(line) for p in patterns)


def excluded(path: str, exclude: list[str]) -> bool:
    base = os.path.basename(path)
    return any(fnmatch.fnmatch(path, pat) or fnmatch.fnmatch(base, pat) for pat in exclude)


@dataclass
class PullRequest:
    number: int
    title: str = ""
    body: str = ""
    draft: bool = False
    base_ref: str = ""
    head_sha: str = ""
    head_ref: str = ""
    author: str = ""
    labels: list[str] = field(default_factory=list)
    url: str = ""

    @property
    def ref(self) -> str:
        return f"refs/pr/{self.number}"


@dataclass
class MergeResult:
    tree: str
    clean: bool
    conflict_files: list[str] = field(default_factory=list)


@dataclass
class Hunk:
    path: str
    old_path: str
    old_start: int
    old_count: int
    new_start: int
    new_count: int
    removed: list[str] = field(default_factory=list)
    added: list[str] = field(default_factory=list)


@dataclass
class Facts:
    cfg: object
    root: str
    slug: Optional[str]
    base: str
    head: str
    pr_head: str
    merge_base: str
    this_pr: Optional[PullRequest]
    others: list[PullRequest]
    pr_list_available: bool
    in_checks: bool




# ---- repository and pull requests ----

def repo_slug(cfg) -> Optional[str]:
    """"OWNER/REPO": cfg.github_repo, else parsed from the origin URL (https, ssh or scp-like). None if unknown."""
    if getattr(cfg, "github_repo", ""):
        return cfg.github_repo.strip().strip("/")
    proc = git_run(["remote", "get-url", "origin"])
    url = proc.stdout.strip()
    if proc.returncode != 0 or not url:
        return None
    # Only real remote URLs: a local path origin says nothing about the GitHub repo.
    if "://" not in url and not re.match(r"^[\w.-]+@[\w.-]+:", url):
        return None
    m = re.search(r"[:/]([^/:]+)/([^/]+?)(?:\.git)?/?$", url)
    return f"{m.group(1)}/{m.group(2)}" if m else None


def fetch_pr_refs(reporter) -> bool:
    """Fetch every open PR's head into refs/pr/<number>. False (with a log line) when there is no origin or it fails."""
    if not git_ok(["remote", "get-url", "origin"]):
        reporter.log("no 'origin' remote: PR heads not fetched")
        return False
    try:
        proc = git_run(["fetch", "--quiet", "--no-tags", "origin", "+refs/pull/*/head:refs/pr/*"], timeout=300)
    except subprocess.TimeoutExpired:
        reporter.log("fetching PR heads timed out")
        return False
    if proc.returncode != 0:
        reporter.log(f"fetching PR heads failed: {proc.stderr.strip()[:300]}")
        return False
    return True


# In-memory copy of the open PR list for this run, keyed by (api url, slug). None = known to be unavailable.
_PR_CACHE: dict = {}
_CACHE_MAX_AGE = 600  # seconds


def _cache_file(cfg, slug: str) -> str:
    folder = cfg.cache_dir or os.path.join(tempfile.gettempdir(), "master-crosscheck")
    return os.path.join(folder, "pulls-" + re.sub(r"[^A-Za-z0-9_.-]", "_", slug) + ".json")


def _parse_pulls(data) -> list[PullRequest]:
    prs = []
    for item in data:
        head = item.get("head") or {}
        base = item.get("base") or {}
        prs.append(PullRequest(
            number=int(item["number"]),
            title=item.get("title") or "",
            body=item.get("body") or "",
            draft=bool(item.get("draft")),
            base_ref=base.get("ref") or "",
            head_sha=head.get("sha") or "",
            head_ref=head.get("ref") or "",
            author=(item.get("user") or {}).get("login") or "",
            labels=[label.get("name", "") for label in item.get("labels") or [] if isinstance(label, dict)],
            url=item.get("html_url") or "",
        ))
    return prs


def _retry_after(value: Optional[str]) -> float:
    if not value:
        return 1.0
    try:
        seconds = float(value)
    except ValueError:
        try:
            seconds = email.utils.parsedate_to_datetime(value).timestamp() - time.time()
        except (TypeError, ValueError):
            seconds = 1.0
    return max(0.0, min(seconds, 10.0))


def open_prs(cfg, reporter) -> Optional[list[PullRequest]]:
    """The repo's open PRs from ONE GitHub API call per run, cached in memory and on disk. None = unavailable."""
    slug = repo_slug(cfg)
    if not slug:
        _pr_list_unavailable(reporter, "repository OWNER/REPO unknown")
        return None
    key = (cfg.github_api_url, slug)
    if key in _PR_CACHE:
        return _PR_CACHE[key]

    path = _cache_file(cfg, slug)
    try:
        if time.time() - os.path.getmtime(path) < _CACHE_MAX_AGE:
            with open(path, encoding="utf-8") as f:
                cached = json.load(f)
            if cached.get("slug") == slug and cached.get("api") == cfg.github_api_url:
                prs = _parse_pulls(cached["pulls"])
                _PR_CACHE[key] = prs
                return prs
    except (OSError, ValueError, KeyError, TypeError):
        pass

    url = f"{cfg.github_api_url}/repos/{slug}/pulls?state=open&per_page=50"
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "master-crosscheck"}
    if cfg.github_token:
        headers["Authorization"] = f"Bearer {cfg.github_token}"
    prs = None
    reason = ""
    for attempt in range(2):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=20) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            if not isinstance(data, list):
                raise ValueError("answer is not a list")
            prs = _parse_pulls(data)
            break
        except urllib.error.HTTPError as e:
            reason = f"HTTP {e.code}"
            e.close()
            if e.code in (403, 429) and attempt == 0:
                wait = _retry_after(e.headers.get("Retry-After") if e.headers else None)
                reporter.log(f"GitHub answered {e.code}; retrying in {wait:.0f} s")
                time.sleep(wait)
                continue
            break
        except Exception as e:  # network, JSON, unexpected shape: never raise
            reason = f"{type(e).__name__}: {e}"[:200]
            break

    _PR_CACHE[key] = prs
    if prs is None:
        _pr_list_unavailable(reporter, reason)
        return None
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        tmp = f"{path}.{os.getpid()}.tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump({"slug": slug, "api": cfg.github_api_url, "fetched_at": time.time(), "pulls": data}, f)
        os.replace(tmp, path)
    except OSError as e:
        reporter.log(f"could not write the PR list cache: {e}")
    return prs


# ---- commits, trial merges ----

def merge_base(a: str, b: str) -> Optional[str]:
    proc = git_run(["merge-base", a, b])
    out = proc.stdout.strip()
    return out.splitlines()[0] if proc.returncode == 0 and out else None


def is_ancestor(a: str, b: str) -> bool:
    return git_ok(["merge-base", "--is-ancestor", a, b])


def merge_tree(a: str, b: str) -> MergeResult:
    """Trial merge of commits a and b (git >= 2.38). Nothing touches the work tree or any ref."""
    args = ["-c", "core.quotePath=false", "merge-tree", "--write-tree", "--name-only", "--no-messages", a, b]
    proc = git_run(args)
    if proc.returncode not in (0, 1):
        raise GitError(args, proc.returncode, proc.stderr)
    lines = [line for line in proc.stdout.splitlines() if line.strip()]
    if not lines or not re.fullmatch(r"[0-9a-f]{40,64}", lines[0].strip()):
        raise GitError(args, proc.returncode, proc.stderr or "no tree in merge-tree output")
    files: list[str] = []
    for line in lines[1:]:
        if line not in files:
            files.append(line)
    return MergeResult(tree=lines[0].strip(), clean=proc.returncode == 0, conflict_files=files)


def commit_tree(tree: str, parents: list[str], message: str = "master trial merge") -> str:
    args = ["commit-tree", tree]
    for parent in parents:
        args += ["-p", parent]
    return git(args + ["-m", message]).strip()


# ---- diffs ----

_HUNK_RE = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@")
_DIFF_CMD = ["-c", "core.quotePath=false", "--literal-pathspecs", "diff", *SAFE_DIFF_FLAGS, "--no-renames",
             "--src-prefix=a/", "--dst-prefix=b/"]


def _diff_path(line: str, prefix: str) -> str:
    """Path from a '--- a/x' / '+++ b/x' line; '' for /dev/null."""
    name = line[4:].rstrip("\n")
    if name.endswith("\t"):
        name = name[:-1]
    if name == "/dev/null":
        return ""
    if len(name) >= 2 and name[0] == '"' and name[-1] == '"':
        name = name[1:-1]
    return name[len(prefix):] if name.startswith(prefix) else name


def _header_path(line: str) -> str:
    """Path from 'diff --git a/x b/x' (old and new are the same without renames)."""
    rest = line[len("diff --git "):].rstrip("\n")
    if rest.startswith('"'):
        return rest.split('"')[1][2:]
    half = (len(rest) - 5) // 2
    return rest[2:2 + half]


def diff_hunks(a: str, b: str, paths: Optional[list[str]] = None, exclude: Optional[list[str]] = None) -> list[Hunk]:
    """Hunks of `git diff -U0 a b`. Binary files are skipped; excluded paths are dropped."""
    args = [*_DIFF_CMD, "-U0", a, b]
    if paths:
        args += ["--", *paths]
    out = git(args)
    hunks: list[Hunk] = []
    old_path = new_path = ""
    current: Optional[Hunk] = None
    old_left = new_left = 0
    for line in out.split("\n"):
        if current is not None and (old_left > 0 or new_left > 0):
            if line.startswith("-") and old_left > 0:
                current.removed.append(line[1:])
                old_left -= 1
                continue
            if line.startswith("+") and new_left > 0:
                current.added.append(line[1:])
                new_left -= 1
                continue
            if line.startswith("\\"):
                continue
            old_left = new_left = 0  # malformed: fall through to header parsing
        if line.startswith("\\"):
            continue
        if line.startswith("diff --git "):
            current = None
            old_path = new_path = _header_path(line)
        elif line.startswith("--- "):
            old_path = _diff_path(line, "a/")
        elif line.startswith("+++ "):
            new_path = _diff_path(line, "b/")
        elif line.startswith("@@ "):
            m = _HUNK_RE.match(line)
            if not m:
                current = None
                continue
            old_count = int(m.group(2)) if m.group(2) is not None else 1
            new_count = int(m.group(4)) if m.group(4) is not None else 1
            current = Hunk(path=new_path, old_path=old_path, old_start=int(m.group(1)), old_count=old_count,
                           new_start=int(m.group(3)), new_count=new_count)
            old_left, new_left = old_count, new_count
            if not exclude or not excluded(new_path or old_path, exclude):
                hunks.append(current)
    return hunks


def changed_files(a: str, b: str) -> list[str]:
    out = git(["-c", "core.quotePath=false", "diff", *SAFE_DIFF_FLAGS, "--no-renames", "--name-only", "-z", a, b])
    return [p for p in out.split("\0") if p]


def diff_text(a: str, b: str, exclude: list[str], max_chars: int) -> tuple[str, list[str]]:
    """Unified diff a..b for the LLM: excluded files and files that don't fit in max_chars are left out and listed."""
    out = git([*_DIFF_CMD, a, b])
    chunks: list[str] = []
    for part in re.split(r"(?m)^(?=diff --git )", out):
        if part.startswith("diff --git "):
            chunks.append(part)
    kept: list[str] = []
    skipped: list[str] = []
    used = 0
    for chunk in chunks:
        path = _header_path(chunk.split("\n", 1)[0])
        if excluded(path, exclude) or used + len(chunk) > max_chars:
            skipped.append(path)
            continue
        kept.append(chunk)
        used += len(chunk)
    return "".join(kept), skipped


def pr_range(facts) -> tuple[str, str]:
    """(from, to): what this PR changes as it lands on base. Inside Checks (or when HEAD is a two-parent merge)
    HEAD is the PR merged onto base, so base..head; otherwise the PR's own merge-base..head."""
    parents = git(["rev-list", "--parents", "-n1", facts.head]).split() if facts.head else []
    if len(parents) == 3 or facts.in_checks:
        return facts.base, facts.head
    return facts.merge_base, facts.pr_head


# ---- facts ----

def _default_base() -> Optional[str]:
    for ref in ("refs/remotes/origin/HEAD", "origin/main", "origin/master", "main", "master"):
        sha = rev(ref)
        if sha:
            return sha
    return None


def _local_head(pr: PullRequest) -> Optional[str]:
    return rev(pr.head_sha) or rev(pr.ref)


def gather(cfg, reporter) -> Facts:
    """Everything the checks need to know (plan section 3A). Never raises for a missing PR list."""
    root = repo_root()
    slug = repo_slug(cfg)
    in_checks = "CHAINGUARD_BASE_REVISION" in os.environ
    head = rev("HEAD") or ""

    base = rev(cfg.base_revision) if cfg.base_revision else None
    if cfg.base_revision and not base:
        reporter.warning(f"base revision {cfg.base_revision} not found; using the default branch")
    base = base or _default_base()
    if not base:
        reporter.warning("no base branch found (origin/HEAD, origin/main, main...); comparing against HEAD")
        base = head

    prs = open_prs(cfg, reporter)
    if prs is not None:
        fetch_pr_refs(reporter)

    pr_head = rev(cfg.pr_head) if cfg.pr_head else None
    if cfg.pr_head and not pr_head:
        reporter.warning(f"PR_HEAD {cfg.pr_head} not found; working it out from HEAD")
    if not pr_head:
        parents = git(["rev-list", "--parents", "-n1", "HEAD"]).split()
        if len(parents) == 3:
            pr_head = parents[2]
    if not pr_head and prs:
        head_tree = rev("HEAD^{tree}")
        for pr in prs:
            sha = _local_head(pr)
            if not sha:
                continue
            if sha == head:
                pr_head = sha
                break
            try:
                result = merge_tree(base, sha)
            except GitError:
                continue
            if result.clean and result.tree == head_tree:
                pr_head = sha
                break
    pr_head = pr_head or head

    this_pr: Optional[PullRequest] = None
    if cfg.pr_number:
        this_pr = next((p for p in prs or [] if p.number == cfg.pr_number), None) or PullRequest(number=cfg.pr_number)
    elif prs:
        this_pr = next((p for p in prs if p.head_sha == pr_head), None)

    others: list[PullRequest] = []
    for pr in sorted(prs or [], key=lambda p: p.number, reverse=True):
        if this_pr and pr.number == this_pr.number:
            continue
        if this_pr and this_pr.base_ref and pr.base_ref and pr.base_ref != this_pr.base_ref:
            continue
        if cfg.skip_drafts and pr.draft:
            continue
        sha = _local_head(pr)
        if not sha:
            reporter.log(f"skipping #{pr.number}: its head commit is not available locally")
            continue
        if sha != pr.head_sha:
            reporter.log(f"#{pr.number}: head {pr.head_sha[:12] or '?'} not found, using {pr.ref} ({sha[:12]})")
            pr.head_sha = sha
        others.append(pr)
        if len(others) >= cfg.max_open_prs:
            break

    facts = Facts(
        cfg=cfg, root=root, slug=slug, base=base, head=head, pr_head=pr_head,
        merge_base=merge_base(base, pr_head) or base, this_pr=this_pr, others=others,
        pr_list_available=prs is not None, in_checks=in_checks,
    )
    reporter.log(f"base {base[:12]}, head {head[:12]}, PR head {pr_head[:12]}, "
                 f"this PR {('#' + str(this_pr.number)) if this_pr else 'unknown'}, {len(others)} other open PRs")
    return facts
