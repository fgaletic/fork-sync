// Tests for fork detection and coordination on synthetic transcripts. Run: npm test
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { recordInformed, siblingUpdates } from '../coordination';
import { informPrompt, renderTurns, synthesisPrompt } from '../prompts';
import { buildFamilies, extractText, Family, NO_UPDATE, parseSession, projectDirsFor, Session } from '../sessions';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fork-sync-test-'));
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));

let clock = Date.parse('2026-01-01T00:00:00Z');
const ts = () => new Date((clock += 1000)).toISOString();

type Rec = Record<string, unknown>;
const user = (uuid: string, text: string, extra: Rec = {}): Rec => ({ type: 'user', uuid, timestamp: ts(), message: { content: text }, ...extra });
const claude = (uuid: string, text: string, extra: Rec = {}): Rec => ({
  type: 'assistant',
  uuid,
  timestamp: ts(),
  message: { content: [{ type: 'text', text }] },
  ...extra,
});

/** Writes a transcript and parses it with the given creation time. */
function session(id: string, records: Rec[], createdMs: number): Session {
  const file = path.join(tmp, `${id}.jsonl`);
  fs.writeFileSync(file, records.map(r => JSON.stringify(r)).join('\n') + '\n');
  const s = parseSession(file, createdMs + 500, createdMs);
  assert.ok(s, `${id} should parse`);
  return s;
}

const only = (families: Family[], parentId: string) => {
  const f = families.find(x => x.parentId === parentId);
  assert.ok(f, `family of ${parentId} should exist`);
  return f;
};
const ids = (f: Family) => f.branches.map(b => b.session.id).sort();

const P1 = user('u1', 'Plan a todo app');
const P2 = claude('a1', '1. add 2. list 3. done');

test('panel fork: linked by forkedFrom', () => {
  const parent = session('p-panel', [P1, P2], 1);
  const ff = { forkedFrom: { sessionId: 'p-panel', messageUuid: 'a1' } };
  const child = session('c-panel', [{ ...P1, uuid: 'x1', ...ff }, { ...P2, uuid: 'x2', ...ff }, user('c1', 'Pick storage'), claude('c2', 'JSON')], 2);
  const f = only(buildFamilies([parent, child]), 'p-panel');
  assert.deepEqual(ids(f), ['c-panel']);
  assert.equal(f.branches[0].ownTurns.length, 2);
  assert.equal(f.branches[0].label, 'Pick storage');
});

test('CLI forks: two siblings share history, parent stopped at the fork', () => {
  const p = session('p-cli', [P1, P2], 10);
  const a = session('a-cli', [P1, P2, user('ua', 'Storage?'), claude('aa', 'JSON')], 11);
  const b = session('b-cli', [P1, P2, user('ub', 'Commands?'), claude('ab', 'add/list')], 12);
  const families = buildFamilies([b, a, p]);
  assert.equal(families.length, 1, 'b must not be taken as a fork of its sibling a');
  assert.deepEqual(ids(only(families, 'p-cli')), ['a-cli', 'b-cli']);
});

test('CLI forks: parent that kept going becomes a branch of its own', () => {
  const p = session('p-cont', [P1, P2, user('u2', 'Now tests'), claude('a2', 'pytest')], 20);
  const a = session('a-cont', [P1, P2, user('ua2', 'Storage?'), claude('aa2', 'JSON')], 21);
  const b = session('b-cont', [P1, P2, user('ub2', 'Commands?'), claude('ab2', 'add')], 22);
  const f = only(buildFamilies([p, a, b]), 'p-cont');
  const parent = f.branches.find(x => x.isParent);
  assert.ok(parent);
  assert.deepEqual(parent.ownTurns.map(t => t.uuid), ['u2', 'a2']);
  assert.deepEqual(ids(f), ['a-cont', 'b-cont', 'p-cont']);
});

test('CLI forks: a fork of a fork belongs to the nearer parent', () => {
  const p = session('p-nest', [P1, P2], 30);
  const a = session('a-nest', [P1, P2, user('ua3', 'Storage?'), claude('aa3', 'JSON')], 31);
  const b = session('b-nest', [P1, P2, user('ua3', 'Storage?'), claude('aa3', 'JSON'), user('ub3', 'Schema?'), claude('ab3', 'id,text')], 32);
  const families = buildFamilies([p, a, b]);
  assert.deepEqual(ids(only(families, 'p-nest')), ['a-nest']);
  assert.deepEqual(ids(only(families, 'a-nest')), ['b-nest']);
});

test('a session that is only a copy of another is not a fork', () => {
  const p = session('p-copy', [P1, P2], 40);
  const copy = session('c-copy', [P1, P2], 41);
  assert.equal(buildFamilies([p, copy]).length, 0);
});

test('without a birth time, creation comes from bookkeeping records, not copied messages', () => {
  const q = (t: string) => ({ type: 'queue-operation', operation: 'enqueue', timestamp: t });
  const write = (id: string, recs: Rec[]) => {
    const file = path.join(tmp, `${id}.jsonl`);
    fs.writeFileSync(file, recs.map(r => JSON.stringify(r)).join('\n'));
    return parseSession(file, Date.now())!;
  };
  // The child's copied messages keep the parent's old timestamps; its queue-operation is new.
  const p = write('p-bt', [q('2026-02-01T00:00:00Z'), P1, P2]);
  const c = write('c-bt', [q('2026-02-02T00:00:00Z'), P1, P2, user('u-bt', 'Branch'), claude('a-bt', 'ok')]);
  assert.ok(p.createdMs < c.createdMs);
  assert.deepEqual(ids(only(buildFamilies([c, p]), 'p-bt')), ['c-bt']);
});

test('sidechains, meta records, tool results and system reminders are left out', () => {
  assert.equal(extractText([{ type: 'tool_result', content: 'secret output' }]), '');
  assert.equal(extractText('Hi<system-reminder>internal</system-reminder>'), 'Hi');
  const s = session(
    's-filter',
    [P1, claude('side', 'subagent', { isSidechain: true }), user('meta', 'meta', { isMeta: true }), P2],
    50,
  );
  assert.deepEqual(s.turns.map(t => t.uuid), ['u1', 'a1']);
});

test('inform: deltas only, and Fork Sync prompts and no-update replies are never forwarded', () => {
  const p = session('p-inf', [P1, P2], 60);
  const aOwn = [user('ua4', 'Storage?'), claude('aa4', 'JSON')];
  const a = session('a-inf', [P1, P2, ...aOwn], 61);
  const b = session('b-inf', [P1, P2, user('ub4', 'Commands?'), claude('ab4', 'add/list')], 62);
  let f = only(buildFamilies([p, a, b]), 'p-inf');
  const branchB = f.branches.find(x => x.session.id === 'b-inf')!;

  const first = siblingUpdates(f, branchB, {});
  assert.equal(first.length, 1);
  assert.equal(first[0].isDelta, false);
  assert.match(informPrompt(branchB, f, first, 5000), /JSON/);
  const state = recordInformed({}, branchB, first);
  assert.deepEqual(siblingUpdates(f, branchB, state), [], 'nothing new yet');

  // a receives a briefing, answers "no update", then does real work.
  const a2 = session(
    'a-inf',
    [P1, P2, ...aOwn, user('br', '[Fork Sync · briefing] ...'), claude('nu', NO_UPDATE), user('ua5', 'Atomic writes?'), claude('aa5', 'temp + rename')],
    61,
  );
  f = only(buildFamilies([p, a2, b]), 'p-inf');
  const later = siblingUpdates(f, f.branches.find(x => x.session.id === 'b-inf')!, state);
  assert.equal(later.length, 1);
  assert.equal(later[0].isDelta, true);
  assert.deepEqual(later[0].turns.map(t => t.uuid), ['ua5', 'aa5']);
  assert.ok(!synthesisPrompt(f, 10000).includes('[Fork Sync'), 'synthesis skips Fork Sync prompts');
});

test('inform: a reply to a briefing is not news by itself, but travels with the next real turn', () => {
  const p = session('p-rep', [P1, P2], 70);
  const aOwn = [user('ua6', 'Storage?'), claude('aa6', 'JSON')];
  const a = session('a-rep', [P1, P2, ...aOwn], 71);
  const b = session('b-rep', [P1, P2, user('ub6', 'Commands?'), claude('ab6', 'add/list')], 72);
  let f = only(buildFamilies([p, a, b]), 'p-rep');
  const target = () => f.branches.find(x => x.session.id === 'b-rep')!;
  const state = recordInformed({}, target(), siblingUpdates(f, target(), {}));

  const briefed = [...aOwn, user('br6', '[Fork Sync · briefing from sibling branches] ...'), claude('re6', 'Noted: commands need stable IDs.')];
  f = only(buildFamilies([p, session('a-rep', [P1, P2, ...briefed], 71), b]), 'p-rep');
  assert.deepEqual(siblingUpdates(f, target(), state), [], 'a reply alone is not news');

  const worked = [...briefed, user('ua7', 'Add IDs'), claude('aa7', 'next_id counter')];
  f = only(buildFamilies([p, session('a-rep', [P1, P2, ...worked], 71), b]), 'p-rep');
  const ups = siblingUpdates(f, target(), state);
  assert.deepEqual(ups[0].turns.map(t => t.uuid), ['re6', 'ua7', 'aa7']);
});

test('long branches keep the opening prompt and the latest turns', () => {
  const turns = Array.from({ length: 40 }, (_, i) => ({
    uuid: `t${i}`,
    role: (i % 2 ? 'assistant' : 'user') as 'user' | 'assistant',
    text: `turn ${i} ${'x'.repeat(200)}`,
    timestamp: '',
    order: i,
    inherited: false,
  }));
  const out = renderTurns(turns, 2000);
  assert.ok(out.length < 2400);
  assert.match(out, /turn 0 /);
  assert.match(out, /turn 39 /);
  assert.match(out, /earlier turns omitted/);
});

test('workspace folders match their project folder and its Claude worktrees, case-insensitively', () => {
  const root = fs.mkdtempSync(path.join(tmp, 'projects-'));
  for (const d of ['C--dev-app', 'C--dev-app--claude-worktrees-brave-x', 'C--dev-app2', 'C--other']) fs.mkdirSync(path.join(root, d));
  const found = projectDirsFor(root, ['c:\\dev\\app']).map(d => path.basename(d)).sort();
  assert.deepEqual(found, ['C--dev-app', 'C--dev-app--claude-worktrees-brave-x']);
});
