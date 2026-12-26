# Master checks

Master reads a pull request in the context of its ticket and of every other open pull request.
Setup steps are in `docs/setup.md` in the Master repository.

| Check | Question | Needs | Blocks merge? |
|-------|----------|-------|---------------|
| `ticket` | Does this PR do what its ticket asks? | A ticket key in the PR title, a ticket source, an LLM | Yes, when the LLM is confident the ticket isn't done |
| `cross-pr` | Does this PR undo another open PR's work, clash with it later, or need it merged first? | git only | No (advisory) |
| `regression` | Does this PR bring back a fixed bug, or remove a feature or patch, by accident? | git; an LLM to judge intent | Yes, when the change wasn't meant |
| `comment` (optional, off) | Posts all findings as one PR comment | A GitHub identity and an approval per push | No (advisory) |

How to read the results:

- Each check prints a short summary on the Checks tab, and annotations on the exact files and lines.
- Anything about someone else's PR only warns. A teammate's PR never blocks yours.
- Master never fails because of its own problems. If the LLM, the ticket source or the GitHub API is
  unreachable, the check passes with a warning that says why.
- With no LLM configured, `cross-pr` runs as usual and the LLM parts say "skipped: no LLM configured".

The `regression` check works best when commits use prefixes (`fix:`, `feat:`, `patch:`, `hotfix:`) or
carry a ticket key in the message.
