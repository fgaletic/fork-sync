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
    this.iconPath = new vscode.ThemeIcon(
      branch.isParent ? 'arrow-up' : 'git-branch',
      active ? new vscode.ThemeColor('charts.green') : undefined,
    );
    const bits = [`${branch.ownTurns.length} turns`, ago(branch.session.mtimeMs)];
    if (pending) bits.push(`${pending} sibling update${pending === 1 ? '' : 's'} unseen`);
    if (active) bits.push('active');
    this.description = bits.join(' · ');
    this.tooltip = new vscode.MarkdownString(
      `**${branch.session.title}**\n\nSession \`${branch.session.id}\`\n\n${branch.session.cwd ?? ''}`,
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
