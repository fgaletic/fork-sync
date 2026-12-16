// Runs synthesize, inform and merge the way the extension does, against one project folder.
// usage: node scripts/e2e-run.js <projectFolderSuffix> <step>   step = synth | inform | merge
const os = require('os');
const s = require('../out/sessions');
const p = require('../out/prompts');
const c = require('../out/coordination');
const { runClaude } = require('../out/claude');
const fs = require('fs');
const [suffix, step] = process.argv.slice(2);
const statePath = require('path').join(os.tmpdir(), 'fork-sync-e2e-state.json');
const load = () => { const dirs = s.projectDirsFor(s.defaultProjectsDir(), 'all').filter(d => d.endsWith(suffix)); return s.buildFamilies(s.loadSessions(dirs))[0]; };
const run = (cwd, args, input) => runClaude({ claudePath: 'claude', cwd, args: ['--model', 'haiku', ...args], input });
let state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : {};
(async () => {
  const fam = load();
  if (step === 'synth') {
    const r = await run(os.tmpdir(), ['--no-session-persistence'], p.synthesisPrompt(fam, 12000));
    console.log(r.text);
  }
  if (step === 'inform') {
    for (const b of fam.branches) {
      const ups = c.siblingUpdates(fam, b, state);
      console.log(`\n### ${b.label}: ${ups.length} sibling update(s)`, ups.map(u => `${u.turns.length} turns${u.isDelta ? ' (delta)' : ''}`));
      if (!ups.length) continue;
      const r = await run(b.session.cwd, ['--resume', b.session.id], p.informPrompt(b, fam, ups, 5000));
      console.log(`reply (session ${r.sessionId === b.session.id ? 'SAME' : 'DIFFERENT: ' + r.sessionId}):\n${r.text}`);
      state = c.recordInformed(state, b, ups);
    }
    fs.writeFileSync(statePath, JSON.stringify(state));
  }
  if (step === 'pending') {
    for (const b of fam.branches) {
      const ups = c.siblingUpdates(fam, b, state);
      console.log(`${b.label.slice(0, 40)}: ${ups.map(u => `${u.branch.label.slice(0, 25)} -> ${u.turns.length} new turns [${u.turns.map(t => t.role + ':' + t.text.slice(0, 30).replace(/\n/g, ' ')).join(' | ')}]`).join('; ') || 'up to date'}`);
    }
  }
  if (step === 'merge') {
    const syn = (await run(os.tmpdir(), ['--no-session-persistence'], p.synthesisPrompt(fam, 12000))).text;
    const r = await run(fam.parent.cwd, ['--resume', fam.parentId, '--fork-session'], p.mergePrompt(fam, syn, 12000));
    console.log(`merged session ${r.sessionId}\n${r.text}`);
  }
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
