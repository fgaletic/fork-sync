// Creates a throwaway parent chat and two forks in a temp folder. Prints their ids as JSON.
const { runClaude } = require('../out/claude');
const dir = process.argv[2];
const run = (args, input) => runClaude({ claudePath: 'claude', cwd: dir, args: ['--model', 'haiku', ...args], input });
(async () => {
  const p = await run([], 'We are planning a tiny command-line todo app in Python. Reply with a 3-line plan only. Do not use tools.');
  const a = await run(['--resume', p.sessionId, '--fork-session'],
    'Branch task: decide the storage format. Compare JSON file vs SQLite in 3 sentences and pick one. Do not use tools.');
  const b = await run(['--resume', p.sessionId, '--fork-session'],
    'Branch task: design the CLI commands. Propose exactly 4 subcommands with one-line descriptions. Assume storage is undecided. Do not use tools.');
  console.log(JSON.stringify({ parent: p.sessionId, a: a.sessionId, b: b.sessionId, replies: [p.text, a.text, b.text] }, null, 1));
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
