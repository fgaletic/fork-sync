import * as vscode from 'vscode';
import { Branch, Family } from './sessions';
import { branchLabel, familySummaryLine, shortTitle } from './prompts';

export type Node = FamilyNode | BranchNode;

export class FamilyNode extends vscode.TreeItem {
  constructor(public readonly family: Family) {
    super(shortTitle(family.title), vscode.TreeItemCollapsibleState.Expanded);
    this.id = `family:${family.parentId}`;
    this.contextValue = 'family';
    this.iconPath = new vscode.ThemeIcon('git-merge');
    this.description = `${familySummaryLine(family)} · ${ago(family.lastActivity)}`;
    this.tooltip = new vscode.MarkdownString(
      `**${family.title}**\n\nParent session \`${family.parentId}\`\n\n${family.branches.length} branches`,
    );
  }
}

export class BranchNode extends vscode.TreeItem {
  constructor(
    public readonly family: Family,
    public readonly branch: Branch,
    pending: number,
    active: boolean,
  ) {
    super(shortTitle(branchLabel(branch)), vscode.TreeItemCollapsibleState.None);
    this.id = `branch:${family.parentId}:${branch.session.id}`;
    this.contextValue = 'branch';
    // Orange: siblings found things this branch hasn't heard. Green: being written to right now.
    this.iconPath = new vscode.ThemeIcon(
      branch.isParent ? 'arrow-up' : 'git-branch',
      active ? new vscode.ThemeColor('charts.green') : pending ? new vscode.ThemeColor('charts.orange') : undefined,
    );
    // The unseen count comes first: a narrow sidebar cuts the description from the right.
    const bits = [pending ? `${pending} new from siblings` : 'up to date', `${branch.ownTurns.length} turns`, ago(branch.session.mtimeMs)];
    if (active) bits.push('active');
    this.description = bits.join(' · ');
    this.tooltip = new vscode.MarkdownString(
      [
        `**${branchLabel(branch)}**`,
        `${branch.ownTurns.length} turns of its own since the fork · last active ${ago(branch.session.mtimeMs)}`,
        pending
          ? `${pending} sibling${pending === 1 ? ' has' : 's have'} new work this branch hasn't seen. Inform it to share.`
          : 'Has seen everything its siblings did.',
        `Session \`${branch.session.id}\``,
      ].join('\n\n'),
    );
    this.command = { command: 'forkSync.showDigest', title: 'Show digest', arguments: [this] };
  }
}

export class FamiliesProvider implements vscode.TreeDataProvider<Node> {
  private readonly emitter = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private families: Family[] = [];

  constructor(
    private readonly pendingFor: (family: Family, branch: Branch) => number,
    private readonly isActive: (branch: Branch) => boolean,
  ) {}

  setFamilies(f: Family[]) {
    this.families = f;
    this.emitter.fire(undefined);
  }

  getTreeItem(n: Node) {
    return n;
  }

  getChildren(n?: Node): Node[] {
    if (!n) return this.families.map(f => new FamilyNode(f));
    if (n instanceof FamilyNode)
      return n.family.branches.map(b => new BranchNode(n.family, b, this.pendingFor(n.family, b), this.isActive(b)));
    return [];
  }
}

export function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
