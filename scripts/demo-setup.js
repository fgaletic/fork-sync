// Creates the demo chats used for the README GIF and screenshots: a parent chat about choosing a
// database for "Recipe Box", forked into three branches (SQLite, managed Postgres, hosted backend).
// usage: node scripts/demo-setup.js <demo project folder>
// Uses your Claude account. Prints the session ids as JSON.
const fs = require('fs');
const path = require('path');
const { runClaude } = require('../out/claude');
const s = require('../out/sessions');

const dir = process.argv[2];
if (!dir) throw new Error('usage: node scripts/demo-setup.js <folder>');
const run = (args, input) => runClaude({ claudePath: 'claude', cwd: dir, args, input });
const ask = async (args, input) => {
  const r = await run(args, input);
  if (r.isError) throw new Error(r.text);
  return r;
};

const PARENT =
  "I'm building Recipe Box, a recipe-sharing web app. Solo developer, Next.js frontend, " +
  'about 1,000 users in year one, $20 a month hosting budget. Users save recipes, follow each other and ' +
  'search by ingredient. Before I commit to a database, list the 3 options worth comparing, one line each. ' +
  'Keep every reply short. Do not use tools.';

const BRANCHES = [
  {
    title: 'SQLite + Litestream',
    turns: [
      'Make the case for SQLite with Litestream backups. Cover hosting, backups, search by ingredient, and where it breaks. Under 150 words. Do not use tools.',
      'What does it cost per month, and what is the migration path if Recipe Box outgrows it? Under 80 words. Do not use tools.',
    ],
  },
  {
    title: 'Managed Postgres',
    turns: [
      'Make the case for managed Postgres. Cover cost within the $20 budget, search by ingredient, and the follow graph. Under 150 words. Do not use tools.',
      'What would you index first, and what do backup and restore look like? Under 80 words. Do not use tools.',
    ],
  },
  {
    title: 'Hosted backend (Supabase)',
    turns: [
      'Make the case for a hosted backend such as Supabase. Cover auth, free-tier limits, search by ingredient, and lock-in. Under 150 words. Do not use tools.',
      'What happens to cost and data ownership if Recipe Box reaches 10,000 users? Under 80 words. Do not use tools.',
    ],
  },
];

/** Appends a title record the same way the Claude app does when a chat is renamed. */
function setTitle(sessionId, title) {
  const proj = s.projectDirsFor(s.defaultProjectsDir(), [dir])[0];
  const file = path.join(proj, `${sessionId}.jsonl`);
  fs.appendFileSync(file, JSON.stringify({ type: 'custom-title', customTitle: title, sessionId }) + '\n');
}

(async () => {
  const parent = await ask([], PARENT);
  setTitle(parent.sessionId, 'Recipe Box: choosing a database');
  const out = { parent: parent.sessionId, branches: [] };
  for (const b of BRANCHES) {
    const first = await ask(['--resume', parent.sessionId, '--fork-session'], b.turns[0]);
    for (const t of b.turns.slice(1)) await ask(['--resume', first.sessionId], t);
    setTitle(first.sessionId, b.title);
    out.branches.push({ title: b.title, id: first.sessionId });
    console.error(`made ${b.title}`);
  }
  console.log(JSON.stringify(out, null, 1));
})().catch(e => {
  console.error('ERR', e.message);
  process.exit(1);
});
