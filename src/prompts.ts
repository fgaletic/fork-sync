// Builds the text sent to Claude: branch digests, the synthesis prompt, the merge prompt
// and the per-branch briefing. No vscode import.

import { Branch, Family, NO_UPDATE, Turn, oneLine, withoutForkSyncPrompts } from './sessions';

export function branchLabel(b: Branch): string {
  return b.label;
}

/**
 * Renders a branch's own turns. When it is too long, the first prompt (what the branch set
 * out to do) and the most recent turns (where it ended up) are kept; the middle is cut.
 */
export function renderTurns(turns: Turn[], maxChars: number): string {
  const parts = turns.map(t => `${t.role === 'user' ? 'USER' : 'CLAUDE'}: ${t.text}`);
  const full = parts.join('\n\n');
  if (full.length <= maxChars) return full;

  const head = parts[0].slice(0, Math.floor(maxChars * 0.2));
  const budget = maxChars - head.length - 60;
  const tail: string[] = [];
  let used = 0;
  for (let i = parts.length - 1; i > 0; i--) {
    const p = parts[i];
    if (used + p.length > budget) {
      if (!tail.length) tail.unshift('…' + p.slice(p.length - budget));
      break;
    }
    tail.unshift(p);
    used += p.length + 2;
  }
  return `${head}\n\n[… ${turns.length - 1 - tail.length} earlier turns omitted …]\n\n${tail.join('\n\n')}`;
}

export function branchDigest(b: Branch, maxChars: number, turns: Turn[] = withoutForkSyncPrompts(b.ownTurns)): string {
  return [
    `### Branch: ${branchLabel(b)}`,
    `session ${b.session.id} · ${turns.length} turns`,
    '',
    renderTurns(turns, maxChars),
  ].join('\n');
}

/** Branches that did something after the fork; empty forks have nothing to contribute. */
export function workingBranches(family: Family): Branch[] {
  return family.branches.filter(b => b.ownTurns.length > 0);
}

/** A branch's own work as a readable page (for people, not for Claude). */
export function branchPage(b: Branch): string {
  const turns = withoutForkSyncPrompts(b.ownTurns);
  const body = turns.map(t => `#### ${t.role === 'user' ? 'You' : 'Claude'}\n\n${t.text}`).join('\n\n');
  return `# ${branchLabel(b)}\n\n*${turns.length} turns since the fork · session \`${b.session.id}\`*\n\n---\n\n${body}`;
}

export function synthesisPrompt(family: Family, maxCharsPerBranch: number): string {
  const branches = workingBranches(family);
  const digests = branches.map(b => branchDigest(b, maxCharsPerBranch)).join('\n\n---\n\n');
  return `You are reconciling parallel lines of work. The conversation "${family.title}" was forked into ${branches.length} branches. Each branch kept the shared history and then went its own way. Below is what each branch did after the fork.

Write a synthesis in Markdown with these sections:

## Per-branch findings
For each branch (use its name): what it set out to do, what it found or decided, the evidence it relied on, and what it left open. Keep concrete details: file paths, numbers, commands, names. Do not flatten them into generalities.

## Agreements
Conclusions that two or more branches reached independently.

## Conflicts
Where branches contradict each other. For each: the positions, which is better supported and why, or what would settle it.

## Duplicated work
Work done more than once.

## Gaps
What no branch covered that the shared goal needs.

## Unified plan
One ordered plan that keeps the strongest result of every branch.

Do not use tools. Work only from the text below.

${digests}`;
}

export function mergePrompt(family: Family, synthesis: string, maxCharsPerBranch: number): string {
  const branches = workingBranches(family);
  const digests = branches.map(b => branchDigest(b, maxCharsPerBranch)).join('\n\n---\n\n');
  return `[Fork Sync · merge]
This chat is a fork of "${family.title}", the conversation that was split into ${branches.length} parallel branches. Those branches have now been merged back into this one. You did not see their work yourself; it is summarized below, followed by each branch's own transcript excerpt so that no detail is lost.

Treat the branches' findings as work already done in this conversation. Where they conflict, state which position you adopt and why. Then reply with:
1. The merged state in under 250 words.
2. The conflicts you resolved and how.
3. The next step from the unified plan.
Do not start working on that step yet.

# Synthesis
${synthesis}

# Branch excerpts
${digests}`;
}

export interface SiblingUpdate {
  branch: Branch;
  turns: Turn[];
  /** True when this sibling was already described to the target before; only new turns are sent. */
  isDelta: boolean;
}

export function informPrompt(target: Branch, family: Family, updates: SiblingUpdate[], maxCharsPerSibling: number): string {
  const blocks = updates
    .map(u =>
      [
        `### ${branchLabel(u.branch)}${u.isDelta ? ' — new since the last briefing' : ''}`,
        renderTurns(u.turns, maxCharsPerSibling),
      ].join('\n'),
    )
    .join('\n\n---\n\n');
  return `[Fork Sync · briefing from sibling branches]
You are one of ${family.branches.length} parallel branches forked from the same conversation ("${family.title}"). This branch is "${branchLabel(target)}". The other branches have made progress you have not seen. Their work is below.

Keep your own line of work and its depth. Do not switch to their tasks and do not redo what they have done. Use their findings only where they bear on yours.

Reply in under 200 words, with no tool use:
- Findings of theirs that change your plan or conclusions, and how.
- Conflicts between their conclusions and yours, with your view of which holds.
- Work you will now skip because a sibling already did it.
- Anything you found that a sibling should know (it will be passed on with your next update).

If none of their work changes anything for you and you have nothing new for them, reply with exactly ${NO_UPDATE} and nothing else.

${blocks}`;
}

export function familySummaryLine(f: Family): string {
  const n = f.branches.length;
  return `${n} branch${n === 1 ? '' : 'es'}`;
}

export function shortTitle(s: string): string {
  return oneLine(s, 60);
}
