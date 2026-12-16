// Tracks what each branch has been told about its siblings. No vscode import.

import { SiblingUpdate } from './prompts';
import { Branch, Family, lastTimestamp, Turn, turnsSince, withoutForkSyncPrompts } from './sessions';

/** targetSessionId -> siblingSessionId -> timestamp of the last sibling turn the target was told about */
export type InformedState = Record<string, Record<string, string>>;

/**
 * Siblings of `target` with work it has not been told about. Fork Sync's own prompts are left out.
 * A branch's reply to a briefing is not news on its own (otherwise every Inform round would create
 * the next one); it travels along with that branch's next real turn.
 */
export function siblingUpdates(family: Family, target: Branch, state: InformedState): SiblingUpdate[] {
  const seen = state[target.session.id] ?? {};
  const updates: SiblingUpdate[] = [];
  for (const b of family.branches) {
    if (b.session.id === target.session.id) continue;
    const since = seen[b.session.id];
    const turns = withoutForkSyncPrompts(turnsSince(b, since));
    const replies = briefingReplies(b.ownTurns);
    if (turns.some(t => !replies.has(t.uuid))) updates.push({ branch: b, turns, isDelta: !!since });
  }
  return updates;
}

/** UUIDs of the assistant turns that answer a Fork Sync briefing. */
export function briefingReplies(turns: Turn[]): Set<string> {
  const out = new Set<string>();
  let afterBriefing = false;
  for (const t of turns) {
    if (t.role === 'user') afterBriefing = t.text.startsWith('[Fork Sync · briefing');
    else if (afterBriefing) out.add(t.uuid);
  }
  return out;
}

/** Returns a new state recording that `target` has now seen everything in `updates`. */
export function recordInformed(state: InformedState, target: Branch, updates: SiblingUpdate[]): InformedState {
  const row = { ...(state[target.session.id] ?? {}) };
  for (const u of updates) {
    const ts = lastTimestamp(u.turns);
    if (ts) row[u.branch.session.id] = ts;
  }
  return { ...state, [target.session.id]: row };
}
