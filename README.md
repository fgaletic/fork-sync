# Fork Sync

**Reconcile forked Claude Code chats: synthesize them, merge them, or brief each branch on what its siblings found.**

> Unofficial and not affiliated with Anthropic. Works with [Claude Code](https://docs.anthropic.com/en/docs/claude-code).

![Fork Sync: inform three forked chats, synthesize them, then merge them into one](media/demo.gif)

*A one-minute demo: three forks of a database-choice chat. Inform all, Synthesize, then Merge.*

Forking a chat is the cheapest way to explore several approaches at once: one branch tries the storage layer, another the API, a third the tests. The hard part comes afterwards. Each branch knows only its own work, the findings sit in separate transcripts, and pasting summaries between them by hand throws away the detail that made forking worthwhile.

Fork Sync keeps every branch's depth and still lets them coordinate.

## What it does

Open the **Fork Sync** view in the activity bar. Chats forked from the same parent are grouped together, and each branch shows how many sibling updates it hasn't seen yet.

| On | Action | What happens |
|---|---|---|
| A family | **Synthesize** | A Markdown report: what each branch found and on what evidence, where branches agree, where they conflict and which side is better supported, duplicated work, gaps, and one unified plan. Nothing is saved as a chat. |
| A family | **Merge** | A new chat forked from the parent, given the synthesis and each branch's own transcript excerpt. It reports the merged state and how it resolved the conflicts. The branches are left as they are. |
| A family | **Inform all** | Briefs every branch on its siblings' new work. |
| A branch | **Inform** | Adds one briefing turn to that chat. The branch replies with what changes its plan, what conflicts, what it can now skip, and what its siblings should know. The replies open as a page, and the full exchange is in the *Fork Sync* output panel. |
| A branch | Preview briefing · Show digest · Resume in terminal | Check what would be sent, read the branch's own work, or reopen the chat. |

### Screenshots

| What each branch took from its siblings | The synthesis report | The merged chat |
|---|---|---|
| ![Replies to Inform all](media/screenshots/replies.png) | ![Synthesis with agreements and conflicts](media/screenshots/synthesis.png) | ![The merged chat in the panel](media/screenshots/merged.png) |

### How each branch keeps its depth

- **Briefings add, never replace.** A branch keeps its whole context. The briefing tells it to stay on its own line of work and only take on what bears on it.
- **Only new work is sent.** Fork Sync remembers the last sibling turn each branch was told about, so the next briefing carries only what came after.
- **No echo.** Fork Sync's own briefing and merge prompts are never forwarded, and a branch with nothing to add replies `[no-update]`, which is dropped too. Repeated rounds settle down instead of feeding on each other.
- **Long branches are cut in the middle.** The opening prompt (the goal) and the latest turns (the conclusions) are kept.

## How it compares

The Claude desktop app already links a fork to the chat it came from: when a fork finishes a turn, its short report goes back to the parent. Fork Sync covers what that doesn't:

| | Claude desktop app (fork → parent) | Fork Sync |
|---|---|---|
| Direction | Fork to its parent only | Every branch with every sibling |
| What is passed | A short report from the fork's latest turn | Each sibling's new work, cut to fit |
| Siblings hear from each other | No | Yes |
| Synthesis (agreements, conflicts, gaps, plan) | No | Yes |
| Merge into a new chat | No | Yes |
| VS Code panel and CLI chats | No, desktop app only | Yes |

## How forks are found

Claude Code keeps each chat in `~/.claude/projects/<project>/<session>.jsonl`.

- **Forks made in the chat panel** mark each copied message with `forkedFrom`.
- **Forks made with `claude --resume <id> --fork-session`** carry no marker but copy the parent's messages with the same IDs. Fork Sync links such a chat to the older chat it shares the longest run of messages with.

A parent that kept going after the fork appears as a branch of its own ("parent, continued"). A fork of a fork is grouped under its nearest parent. Only user and assistant text is read; tool calls, tool output, thinking and subagent chats are left out.

## Privacy

- No telemetry. Fork Sync makes no network calls of its own.
- Transcripts are read locally. Text leaves your machine only through the `claude` CLI, when you run Synthesize, Merge or Inform, under your own Claude account and usage.
- Synthesis runs with `--no-session-persistence`, so it doesn't leave a chat behind.

## Requirements

- VS Code 1.90 or later, or Cursor, Windsurf or VSCodium.
- Claude Code. Fork Sync uses `claude` from your PATH, or the copy bundled with the Claude Code VS Code extension.

## Settings

| Setting | Default | |
|---|---|---|
| `forkSync.scope` | `workspace` | `workspace` shows forks of the open folders, including chats run in their `.claude/worktrees`. `all` shows every project. The filter button switches it. |
| `forkSync.informDelivery` | `headless` | `headless` appends the briefing with `claude -p --resume`. Use `clipboard` for a chat open in the Claude panel: a panel doesn't reload a transcript that changed underneath it. |
| `forkSync.claudePath` | `claude` | Path to the CLI. |
| `forkSync.model` | *(CLI default)* | Model for Synthesize, Merge and Inform. |
| `forkSync.digestCharsPerBranch` | `12000` | How much of each branch goes into a synthesis or merge. |
| `forkSync.briefingCharsPerSibling` | `5000` | How much of each sibling goes into a briefing. |
| `forkSync.activeWindowSeconds` | `90` | A branch written to this recently is shown as active, and headless Inform asks before touching it. |

## Limitations

- Fork Sync reads Claude Code's transcript files, whose format is internal and undocumented. A Claude Code update can break detection. Please [open an issue](https://github.com/fgaletic/fork-sync/issues) if that happens.
- Synthesize, Merge and Inform each run Claude and use your usage.
- Headless Inform writes to the chat's transcript. Don't run it on a chat that is in the middle of a turn.

## Development

```sh
npm install
npm test                 # compile and run the tests on synthetic transcripts
node scripts/scan.js     # list the fork families found in your own transcripts
```

Press F5 in VS Code to start an Extension Development Host. `npx vsce package` builds a `.vsix`.

Contributions are welcome, especially transcripts (with the content stripped) that Fork Sync gets wrong.

## License

Copyright (C) 2026 Filip Galetic

Fork Sync is licensed under the [GNU Affero General Public License v3.0](LICENSE) or later. You may use, change and share it. If you distribute it, or offer a modified version to others as a service, you must release your source code under the same license.
