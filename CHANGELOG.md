# Changelog

## 0.1.0 (unreleased)

First release.

- Finds forked Claude Code chats in both forms: panel forks (marked with `forkedFrom`) and CLI forks made with `--resume --fork-session` (detected from shared message history).
- Includes a parent that kept going after the fork as a branch of its own, and handles forks of forks.
- **Synthesize**: a report of per-branch findings, agreements, conflicts, duplicated work, gaps and a unified plan.
- **Merge**: a new chat forked from the parent that holds every branch's results.
- **Inform**: briefs a branch on its siblings' new work. Only what it hasn't seen is sent, and Fork Sync's own prompts and "no update" replies are never forwarded, so repeated rounds don't feed on themselves.
- Workspace view includes chats the Claude app ran in that folder's worktrees.
- Uses the `claude` CLI on PATH, or the one bundled with the Claude Code VS Code extension.
- Licensed under AGPL-3.0-or-later.
