// Lists fork families without VS Code: node scripts/scan.js [projectFolderName]
const s = require('../out/sessions');
const p = require('../out/prompts');
const root = s.defaultProjectsDir();
const dirs = s.projectDirsFor(root, 'all').filter(d => !process.argv[2] || d.endsWith(process.argv[2]));
const fams = s.buildFamilies(s.loadSessions(dirs));
for (const f of fams) {
  console.log(`\n${f.title.slice(0, 60)}  [${f.parentId.slice(0, 8)}${f.parent ? '' : ' MISSING'}]`);
  for (const b of f.branches) console.log(`  ${b.isParent ? '^' : '-'} ${b.label.slice(0, 60)} · ${b.ownTurns.length} own / ${b.session.turns.length} total`);
}
console.log(`\n${fams.length} families`);
if (fams[0]) {
  const sp = p.synthesisPrompt(fams[0], 12000);
  console.log(`synthesis prompt for first family: ${sp.length} chars`);
}
