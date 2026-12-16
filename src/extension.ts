import * as os from 'os';
import * as vscode from 'vscode';
import { resolveClaudePath, runClaude } from './claude';
import { branchDigest, branchLabel, informPrompt, mergePrompt, SiblingUpdate, synthesisPrompt } from './prompts';
import {
  Branch,
  buildFamilies,
  defaultProjectsDir,
  Family,
  loadSessions,
  projectDirsFor,
} from './sessions';
import { InformedState, recordInformed, siblingUpdates } from './coordination';
import { BranchNode, FamiliesProvider, FamilyNode } from './tree';

const INFORMED_KEY = 'forkSync.informed';

let output: vscode.OutputChannel;

export function activate(context: vscode.ExtensionContext) {
  output = vscode.window.createOutputChannel('Fork Sync');
  const cfg = () => vscode.workspace.getConfiguration('forkSync');
  const informed = (): InformedState => context.globalState.get<InformedState>(INFORMED_KEY, {});
  const synthesisCache = new Map<string, string>();

  const isActive = (b: Branch) => Date.now() - b.session.mtimeMs < cfg().get<number>('activeWindowSeconds', 90) * 1000;
  const provider = new FamiliesProvider((f, b) => siblingUpdates(f, b, informed()).length, isActive);
  const view = vscode.window.createTreeView('forkSync.families', { treeDataProvider: provider, showCollapseAll: true });
  context.subscriptions.push(view, output);

  let families: Family[] = [];
  const refresh = () => {
    const projectsDir = defaultProjectsDir(cfg().get<string>('projectsDir'));
    const scope = cfg().get<'workspace' | 'all'>('scope', 'workspace');
    const ws = (vscode.workspace.workspaceFolders ?? []).map(f => f.uri.fsPath);
    const dirs = projectDirsFor(projectsDir, scope === 'all' || ws.length === 0 ? 'all' : ws);
    families = buildFamilies(loadSessions(dirs));
    provider.setFamilies(families);
    view.message = families.length
      ? undefined
      : scope === 'workspace'
        ? 'No forked Claude Code chats for this workspace. Use the filter button to show every project.'
        : 'No forked Claude Code chats found.';
  };

  // Watch the transcripts, debounced: an active chat writes many lines per second.
  let timer: NodeJS.Timeout | undefined;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(refresh, 1500);
  };
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(vscode.Uri.file(defaultProjectsDir(cfg().get<string>('projectsDir'))), '**/*.jsonl'),
  );
  watcher.onDidChange(schedule);
  watcher.onDidCreate(schedule);
  watcher.onDidDelete(schedule);
  context.subscriptions.push(
    watcher,
    vscode.workspace.onDidChangeConfiguration(e => e.affectsConfiguration('forkSync') && refresh()),
    vscode.workspace.onDidChangeWorkspaceFolders(refresh),
    { dispose: () => clearTimeout(timer) },
  );

  const claudeArgs = (extra: string[]) => {
    const model = cfg().get<string>('model', '').trim();
    return model ? ['--model', model, ...extra] : extra;
  };
  const cwdFor = (b: Branch | undefined) =>
    b?.session.cwd ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir();

  async function synthesize(family: Family, force: boolean): Promise<string> {
    const key = signature(family);
    if (!force && synthesisCache.has(key)) return synthesisCache.get(key)!;
    const prompt = synthesisPrompt(family, cfg().get<number>('digestCharsPerBranch', 12000));
    const text = await withCancellableProgress(`Synthesizing ${family.branches.length} branches…`, signal =>
      runClaude({
        claudePath: cfg().get<string>('claudePath', 'claude'),
        // Not saved and run outside the project, so the synthesis never shows up as a chat.
        cwd: os.tmpdir(),
        args: claudeArgs(['--no-session-persistence']),
        input: prompt,
        signal,
      }),
    );
    if (text.isError) throw new Error(text.text || 'Synthesis failed');
    synthesisCache.set(key, text.text);
    return text.text;
  }

  async function inform(family: Family, target: Branch, opts: { quiet?: boolean } = {}): Promise<boolean> {
    const state = informed();
    const updates = siblingUpdates(family, target, state);
    if (!updates.length) {
      if (!opts.quiet) vscode.window.showInformationMessage(`"${branchLabel(target)}" has already seen everything its siblings did.`);
      return false;
    }
    const prompt = informPrompt(target, family, updates, cfg().get<number>('briefingCharsPerSibling', 5000));

    if (cfg().get<string>('informDelivery') === 'clipboard') {
      await vscode.env.clipboard.writeText(prompt);
      const pick = await vscode.window.showInformationMessage(
        `Briefing for "${branchLabel(target)}" copied (${updates.length} sibling${updates.length === 1 ? '' : 's'}). Paste it into that chat.`,
        'Mark as delivered',
      );
      if (pick) await markInformed(target, updates);
      return !!pick;
    }

    const result = await withCancellableProgress(`Informing "${branchLabel(target)}"…`, signal =>
      runClaude({
        claudePath: cfg().get<string>('claudePath', 'claude'),
        cwd: cwdFor(target),
        args: claudeArgs(['--resume', target.session.id]),
        input: prompt,
        signal,
      }),
    );
    if (result.isError) throw new Error(result.text || 'Inform failed');
    await markInformed(target, updates);
    output.appendLine(`\n=== ${new Date().toLocaleString()} · ${branchLabel(target)} replied ===\n${result.text}`);
    if (!opts.quiet) {
      const pick = await vscode.window.showInformationMessage(`"${branchLabel(target)}" was informed.`, 'Show reply');
      if (pick) output.show(true);
    }
    return true;
  }

  async function markInformed(target: Branch, updates: SiblingUpdate[]) {
    await context.globalState.update(INFORMED_KEY, recordInformed(informed(), target, updates));
    provider.setFamilies(families);
  }

  async function confirmActive(branches: Branch[]): Promise<boolean> {
    if (cfg().get<string>('informDelivery') === 'clipboard') return true;
    const active = branches.filter(isActive);
    if (!active.length) return true;
    const pick = await vscode.window.showWarningMessage(
      `${active.map(b => `"${branchLabel(b)}"`).join(', ')} ${active.length === 1 ? 'was' : 'were'} written to in the last ` +
        `${cfg().get<number>('activeWindowSeconds', 90)}s and may be running. Appending a briefing now can interleave with it.`,
      { modal: true },
      'Inform anyway',
    );
    return pick === 'Inform anyway';
  }

  const familyOf = (n: FamilyNode | BranchNode | undefined) => n?.family;

  const cmd = (id: string, fn: (...a: any[]) => unknown) =>
    context.subscriptions.push(
      vscode.commands.registerCommand(id, async (...a: any[]) => {
        try {
          await fn(...a);
        } catch (e: any) {
          if (e?.message !== 'Cancelled') vscode.window.showErrorMessage(`Fork Sync: ${e?.message ?? e}`);
        }
      }),
    );

  cmd('forkSync.refresh', refresh);

  cmd('forkSync.toggleScope', async () => {
    const next = cfg().get('scope') === 'all' ? 'workspace' : 'all';
    await cfg().update('scope', next, vscode.ConfigurationTarget.Global);
    vscode.window.setStatusBarMessage(`Fork Sync: showing ${next === 'all' ? 'all projects' : 'this workspace'}`, 3000);
  });

  cmd('forkSync.synthesize', async (n?: FamilyNode) => {
    const family = familyOf(n);
    if (!family) return;
    const text = await synthesize(family, true);
    await openMarkdown(`# Synthesis: ${family.title}\n\n${text}`);
  });

  cmd('forkSync.merge', async (n?: FamilyNode) => {
    const family = familyOf(n);
    if (!family) return;
    if (!family.parent) throw new Error('The parent transcript is missing, so there is nothing to fork the merge from.');
    const go = await vscode.window.showInformationMessage(
      `Merge ${family.branches.length} branches of "${family.title}"? This creates a new chat forked from the parent and ` +
        `hands it the synthesis plus each branch's transcript excerpt. The branches themselves are left as they are.`,
      { modal: true },
      'Merge',
    );
    if (go !== 'Merge') return;
    const synthesis = await synthesize(family, false);
    const parentBranch: Branch = { session: family.parent, isParent: true, ownTurns: [], label: family.title };
    const result = await withCancellableProgress('Creating the merged chat…', signal =>
      runClaude({
        claudePath: cfg().get<string>('claudePath', 'claude'),
        cwd: cwdFor(parentBranch),
        args: claudeArgs(['--resume', family.parentId, '--fork-session']),
        input: mergePrompt(family, synthesis, cfg().get<number>('digestCharsPerBranch', 12000)),
        signal,
      }),
    );
    if (result.isError) throw new Error(result.text || 'Merge failed');
    output.appendLine(`\n=== ${new Date().toLocaleString()} · merged chat ${result.sessionId ?? ''} ===\n${result.text}`);
    refresh();
    const pick = await vscode.window.showInformationMessage(
      `Merged chat created${result.sessionId ? ` (${result.sessionId.slice(0, 8)})` : ''}.`,
      ...(result.sessionId ? ['Resume in terminal'] : []),
      'Show reply',
    );
    if (pick === 'Show reply') output.show(true);
    if (pick === 'Resume in terminal' && result.sessionId) openTerminal(result.sessionId, cwdFor(parentBranch), 'merged');
  });

  cmd('forkSync.informBranch', async (n?: BranchNode) => {
    if (!n) return;
    if (!(await confirmActive([n.branch]))) return;
    await inform(n.family, n.branch);
  });

  cmd('forkSync.informAll', async (n?: FamilyNode) => {
    const family = familyOf(n);
    if (!family) return;
    if (cfg().get<string>('informDelivery') === 'clipboard') {
      vscode.window.showInformationMessage('With clipboard delivery, inform each branch from its own row.');
      return;
    }
    if (!(await confirmActive(family.branches))) return;
    // Every briefing is built from the same snapshot, so one branch's reply does not leak into this round.
    let done = 0;
    for (const b of family.branches) if (await inform(family, b, { quiet: true })) done++;
    refresh();
    const pick = await vscode.window.showInformationMessage(
      done ? `Informed ${done} branch${done === 1 ? '' : 'es'}. Their replies are in the Fork Sync output.` : 'Every branch was already up to date.',
      ...(done ? ['Show replies'] : []),
    );
    if (pick) output.show(true);
  });

  cmd('forkSync.previewBriefing', async (n?: BranchNode) => {
    if (!n) return;
    const updates = siblingUpdates(n.family, n.branch, informed());
    if (!updates.length) return vscode.window.showInformationMessage('Nothing new from the siblings.');
    await openMarkdown(informPrompt(n.branch, n.family, updates, cfg().get<number>('briefingCharsPerSibling', 5000)));
  });

  cmd('forkSync.showDigest', async (n?: BranchNode) => {
    if (n) await openMarkdown(branchDigest(n.branch, 200_000));
  });

  cmd('forkSync.openBranch', (n?: BranchNode) => {
    if (n) openTerminal(n.branch.session.id, cwdFor(n.branch), branchLabel(n.branch));
  });

  cmd('forkSync.resetInformed', async () => {
    await context.globalState.update(INFORMED_KEY, {});
    refresh();
  });

  function openTerminal(sessionId: string, cwd: string, label: string) {
    const t = vscode.window.createTerminal({ name: `Claude · ${label.slice(0, 30)}`, cwd });
    t.show();
    const exe = resolveClaudePath(cfg().get<string>('claudePath', 'claude'));
    const quoted = /\s/.test(exe) ? (process.platform === 'win32' ? `& "${exe}"` : `"${exe}"`) : exe;
    t.sendText(`${quoted} --resume ${sessionId}`);
  }

  refresh();
}

function signature(f: Family): string {
  return f.branches.map(b => `${b.session.id}:${b.session.mtimeMs}`).join('|');
}

async function openMarkdown(content: string) {
  const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content });
  await vscode.window.showTextDocument(doc, { preview: false });
}

function withCancellableProgress<T>(title: string, fn: (signal: AbortSignal) => Promise<T>): Thenable<T> {
  return vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Fork Sync: ${title}`, cancellable: true },
    (_p, token) => {
      const ac = new AbortController();
      token.onCancellationRequested(() => ac.abort());
      return fn(ac.signal);
    },
  );
}

export function deactivate() {}
