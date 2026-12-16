// Tracks what each branch has been told about its siblings. No vscode import.

import { SiblingUpdate } from './prompts';
import { Branch, Family, lastTimestamp, turnsSince, withoutForkSyncPrompts } from './sessions';

/** targetSessionId -> siblingSessionId -> timestamp of the last sibling turn the target was told about */
export type InformedState = Record<string, Record<string, string>>;

/** Siblings of `target` with turns it has not been told about. Fork Sync's own briefings are left out to avoid echoes. */
export function siblingUpdates(family: Family, target: Branch, state: InformedState): SiblingUpdate[] {
  const seen = state[target.session.id] ?? {};
  const updates: SiblingUpdate[] = [];
  for (const b of family.branches) {
    if (b.session.id === target.session.id) continue;
    const since = seen[b.session.id];
    const turns = withoutForkSyncPrompts(turnsSince(b, since));
    if (turns.length) updates.push({ branch: b, turns, isDelta: !!since });
  }
  return updates;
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
