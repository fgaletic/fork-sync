// Reads Claude Code transcripts (~/.claude/projects/<encoded cwd>/<sessionId>.jsonl)
// and groups forked sessions into families. No vscode import: testable with plain node.

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export interface Turn {
  uuid: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  /** Position of the record in its file, used to find what came after a fork point. */
  order: number;
  /** Copied from the parent when the session was forked. */
  inherited: boolean;
}

export interface Session {
  id: string;
  file: string;
  projectDir: string;
  cwd?: string;
  title: string;
  /** Set with /rename or by the app, as opposed to taken from the first prompt. */
  hasExplicitTitle: boolean;
  /** Session this one was forked from, if any. */
  parentId?: string;
  /** Parent message UUID at which this session was forked (the latest one seen). */
  forkPointUuid?: string;
  turns: Turn[];
  /** Record UUID -> order, for every record in the file (not just turns). */
  uuidOrder: Map<string, number>;
  mtimeMs: number;
  /** When the transcript file was created; a fork is always created after its parent. */
  createdMs: number;
}

/** One line of work under a family: a forked child, or the parent if it kept going after the fork. */
export interface Branch {
  session: Session;
  isParent: boolean;
  /** Display name. Forks inherit the parent's title, so an untitled fork is named after its first own prompt. */
  label: string;
  /** Turns this branch produced itself, after the fork point. */
  ownTurns: Turn[];
}

export interface Family {
  parentId: string;
  parent?: Session;
  title: string;
  branches: Branch[];
  /** Latest activity across branches. */
  lastActivity: number;
}

export function defaultProjectsDir(override?: string): string {
  if (override && override.trim()) return override.trim();
  const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(base, 'projects');
}

/** Claude Code names a project folder after its cwd with every non-alphanumeric character turned into '-'. */
export function encodeProjectPath(p: string): string {
  return p.replace(/[^a-zA-Z0-9]/g, '-');
}

/** Project folders for the given workspace paths (case-insensitive: VS Code says c:, the CLI says C:). */
export function projectDirsFor(projectsDir: string, workspacePaths: string[] | 'all'): string[] {
  let entries: string[];
  try {
    entries = fs.readdirSync(projectsDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
  } catch {
    return [];
  }
  if (workspacePaths === 'all') return entries.map(e => path.join(projectsDir, e));
  const wanted = workspacePaths.map(p => encodeProjectPath(p).toLowerCase());
  // Chats the Claude app ran in a worktree (<folder>/.claude/worktrees/<name>) belong to the workspace too.
  const matches = (e: string) => wanted.some(w => e === w || e.startsWith(w + '--claude-worktrees-'));
  return entries.filter(e => matches(e.toLowerCase())).map(e => path.join(projectsDir, e));
}

const cache = new Map<string, { mtimeMs: number; size: number; session: Session | undefined }>();

export function parseSessionCached(file: string): Session | undefined {
  let st: fs.Stats;
  try {
    st = fs.statSync(file);
  } catch {
    return undefined;
  }
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.session;
  // Some Linux filesystems report no birth time (0); parseSession then falls back to the transcript itself.
  const session = parseSession(file, st.mtimeMs, st.birthtimeMs || undefined);
  cache.set(file, { mtimeMs: st.mtimeMs, size: st.size, session });
  return session;
}

export function parseSession(file: string, mtimeMs = 0, birthtimeMs?: number): Session | undefined {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  const id = path.basename(file, '.jsonl');
  let customTitle: string | undefined;
  let aiTitle: string | undefined;
  let summary: string | undefined;
  let parentId: string | undefined;
  let forkPointUuid: string | undefined;
  let cwd: string | undefined;
  const turns: Turn[] = [];
  const uuidOrder = new Map<string, number>();
  // Bookkeeping records (no uuid, e.g. queue-operation) are written fresh in every file, unlike copied messages.
  let firstBookkeepingMs: number | undefined;

  const lines = raw.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    let o: any;
    try {
      o = JSON.parse(line);
    } catch {
      continue; // a partially written last line
    }
    if (typeof o.uuid === 'string') uuidOrder.set(o.uuid, i);
    else if (firstBookkeepingMs === undefined && typeof o.timestamp === 'string') {
      const ms = Date.parse(o.timestamp);
      if (!Number.isNaN(ms)) firstBookkeepingMs = ms;
    }
    switch (o.type) {
      case 'custom-title':
        if (o.customTitle) customTitle = o.customTitle;
        continue;
      case 'ai-title':
        aiTitle = o.aiTitle ?? o.title ?? aiTitle;
        continue;
      case 'summary':
        if (o.summary) summary = o.summary;
        continue;
    }
    if (o.forkedFrom?.sessionId && o.forkedFrom.sessionId !== id) {
      parentId ??= o.forkedFrom.sessionId;
      if (o.forkedFrom.messageUuid) forkPointUuid = o.forkedFrom.messageUuid;
    }
    if (typeof o.cwd === 'string') cwd = o.cwd;
    if (o.type !== 'user' && o.type !== 'assistant') continue;
    if (o.isSidechain || o.isMeta || o.isCompactSummary || o.isVisibleInTranscriptOnly) continue;
    const text = extractText(o.message?.content);
    if (!text) continue;
    turns.push({
      uuid: o.uuid,
      role: o.type,
      text,
      timestamp: o.timestamp ?? '',
      order: i,
      inherited: !!o.forkedFrom,
    });
  }

  if (!turns.some(t => t.role === 'user')) return undefined;
  const firstPrompt = turns.find(t => t.role === 'user')!.text;
  const title = customTitle || aiTitle || summary || oneLine(firstPrompt, 70);
  return { id, file, projectDir: path.dirname(file), cwd, title, hasExplicitTitle: !!(customTitle || aiTitle || summary), parentId, forkPointUuid, turns, uuidOrder, mtimeMs,
    createdMs: birthtimeMs ?? firstBookkeepingMs ?? mtimeMs,
  };
}

/** Text blocks only: tool calls, tool results, thinking and images are left out. */
export function extractText(content: unknown): string {
  let text = '';
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) {
    text = content
      .filter((b: any) => b && b.type === 'text' && typeof b.text === 'string')
      .map((b: any) => b.text)
      .join('\n');
  }
  text = text
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '')
    .replace(/<(command-name|command-message|command-args|local-command-stdout|local-command-stderr)>[\s\S]*?<\/\1>/g, '')
    .trim();
  return text;
}

export function oneLine(s: string, max: number): string {
  const flat = s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return flat.length > max ? flat.slice(0, max - 1) + '…' : flat;
}

export function loadSessions(projectDirs: string[]): Session[] {
  // The same session can sit in more than one project folder (a renamed or moved cwd): keep the newest copy.
  const byId = new Map<string, Session>();
  for (const dir of projectDirs) {
    let files: string[];
    try {
      files = fs.readdirSync(dir).filter(f => f.endsWith('.jsonl'));
    } catch {
      continue;
    }
    for (const f of files) {
      const s = parseSessionCached(path.join(dir, f));
      if (!s) continue;
      const prev = byId.get(s.id);
      if (!prev || s.mtimeMs > prev.mtimeMs) byId.set(s.id, s);
    }
  }
  return [...byId.values()];
}

/**
 * Groups sessions by the parent they were forked from. A family is listed once it has at
 * least one forked child; the parent joins as a branch if it kept going after the fork.
 */
export function buildFamilies(sessions: Session[]): Family[] {
  const byId = new Map(sessions.map(s => [s.id, s]));
  const links = new Map<string, ForkLink>();
  for (const s of sessions) {
    const link = s.parentId ? { parentId: s.parentId, forkPointUuid: s.forkPointUuid } : inferParent(s, sessions);
    if (link) links.set(s.id, link);
  }
  const kids = new Map<string, Session[]>();
  for (const s of sessions) {
    const link = links.get(s.id);
    if (!link) continue;
    const list = kids.get(link.parentId) ?? [];
    list.push(s);
    kids.set(link.parentId, list);
  }

  const families: Family[] = [];
  for (const [parentId, children] of kids) {
    const parent = byId.get(parentId);
    const parentUuids = parent ? new Set(parent.uuidOrder.keys()) : undefined;
    const branches: Branch[] = children.map(child => {
      // Inherited turns carry forkedFrom; fall back to UUIDs shared with the parent.
      const ownTurns = child.turns.filter(t => !t.inherited && !(parentUuids && parentUuids.has(t.uuid)));
      return { session: child, isParent: false, ownTurns, label: forkLabel(child, parent, ownTurns) };
    });

    if (parent) {
      // The parent's own branch starts at the earliest point any child forked from.
      const forkOrders = children
        .map(c => links.get(c.id)?.forkPointUuid)
        .map(u => (u ? parent.uuidOrder.get(u) : undefined))
        .filter((n): n is number => n !== undefined);
      if (forkOrders.length) {
        const from = Math.min(...forkOrders);
        const ownTurns = parent.turns.filter(t => t.order > from);
        if (ownTurns.length) branches.unshift({ session: parent, isParent: true, ownTurns, label: `${parent.title} (parent, continued)` });
      }
    }

    const lastActivity = Math.max(...branches.map(b => b.session.mtimeMs));
    families.push({
      parentId,
      parent,
      title: parent?.title ?? `(missing parent ${parentId.slice(0, 8)})`,
      branches,
      lastActivity,
    });
  }
  return families.sort((a, b) => b.lastActivity - a.lastActivity);
}

interface ForkLink {
  parentId: string;
  forkPointUuid?: string;
}

/**
 * Forks made with `claude --resume <id> --fork-session` carry no forkedFrom marker, but they
 * copy the parent's records with the same UUIDs. Among earlier-created sessions that share this
 * one's opening records, the parent is, in order of preference:
 *   1. one whose every record is in this session's shared run (a parent that stopped at the fork;
 *      a sibling always has records of its own),
 *   2. the one sharing the longest run,
 *   3. the oldest.
 */
function inferParent(s: Session, sessions: Session[]): ForkLink | undefined {
  const order = [...s.uuidOrder.keys()];
  if (!order.length) return undefined;
  let best: { session: Session; shared: number; contained: boolean } | undefined;
  for (const t of sessions) {
    if (t === s || t.createdMs >= s.createdMs || !t.uuidOrder.has(order[0])) continue;
    let shared = 0;
    while (shared < order.length && t.uuidOrder.has(order[shared])) shared++;
    const contained = t.uuidOrder.size === shared;
    const better =
      !best ||
      (contained && !best.contained) ||
      (contained === best.contained &&
        (shared > best.shared || (shared === best.shared && t.createdMs < best.session.createdMs)));
    if (better) best = { session: t, shared, contained };
  }
  // A session that is entirely contained in another is a copy, not a fork with work of its own.
  if (!best || best.shared === order.length) return undefined;
  return { parentId: best.session.id, forkPointUuid: order[best.shared - 1] };
}

function forkLabel(child: Session, parent: Session | undefined, ownTurns: Turn[]): string {
  const distinct = child.hasExplicitTitle && child.title !== parent?.title && !/\(fork\)\s*$/.test(child.title);
  if (distinct) return child.title;
  const firstOwn = ownTurns.find(t => t.role === 'user');
  if (firstOwn?.text.startsWith('[Fork Sync · merge]')) return 'Merged chat (Fork Sync)';
  return firstOwn ? oneLine(firstOwn.text, 70) : `${child.title} (no new turns)`;
}

/** What a branch replies to a briefing that changed nothing and has nothing to pass on. */
export const NO_UPDATE = '[no-update]';

/**
 * Drops the prompts Fork Sync itself sent (briefings, merges) and "nothing new" replies, so they
 * are never forwarded or re-synthesized. Without this, every Inform round would create news for
 * the next one.
 */
export function withoutForkSyncPrompts(turns: Turn[]): Turn[] {
  return turns.filter(
    t => !(t.role === 'user' && t.text.startsWith('[Fork Sync')) && !(t.role === 'assistant' && t.text.trim().startsWith(NO_UPDATE)),
  );
}

/** Turns this branch produced after `sinceIso` (all own turns if not given). */
export function turnsSince(branch: Branch, sinceIso?: string): Turn[] {
  if (!sinceIso) return branch.ownTurns;
  return branch.ownTurns.filter(t => t.timestamp > sinceIso);
}

export function lastTimestamp(turns: Turn[]): string | undefined {
  return turns.length ? turns[turns.length - 1].timestamp : undefined;
}
