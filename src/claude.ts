// Runs the Claude Code CLI headless. The prompt goes through stdin, so long briefings
// are not limited by the Windows command-line length.

import { spawn, spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

let resolved: { configured: string; path: string } | undefined;

/**
 * Uses the configured CLI if it runs. If the default "claude" is not on PATH, falls back to the
 * binary bundled with the newest installed Claude Code VS Code extension.
 */
export function resolveClaudePath(configured: string): string {
  if (resolved?.configured === configured) return resolved.path;
  let found = configured;
  if (configured === 'claude') {
    const probe = spawnSync(configured, ['--version'], { shell: process.platform === 'win32', windowsHide: true, timeout: 15000 });
    if (probe.status !== 0) found = bundledClaude() ?? configured;
  }
  resolved = { configured, path: found };
  return found;
}

function bundledClaude(): string | undefined {
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude';
  for (const root of ['.vscode', '.vscode-insiders', '.cursor', '.windsurf'].map(d => path.join(os.homedir(), d, 'extensions'))) {
    let dirs: string[];
    try {
      dirs = fs.readdirSync(root).filter(d => d.startsWith('anthropic.claude-code-'));
    } catch {
      continue;
    }
    dirs.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const d of dirs) {
      const p = path.join(root, d, 'resources', 'native-binary', exe);
      if (fs.existsSync(p)) return p;
    }
  }
  return undefined;
}

export interface ClaudeResult {
  text: string;
  sessionId?: string;
  isError: boolean;
}

export interface RunOptions {
  claudePath: string;
  cwd: string;
  args: string[];
  input: string;
  signal?: AbortSignal;
}

const SAFE_ARG = /^[A-Za-z0-9._:\/@=-]+$/;

export function runClaude(opts: RunOptions): Promise<ClaudeResult> {
  for (const a of opts.args) {
    // shell is used on Windows (claude is a .cmd shim there), so refuse anything that needs quoting.
    if (!SAFE_ARG.test(a)) return Promise.reject(new Error(`Unsafe CLI argument: ${a}`));
  }
  const args = ['-p', '--output-format', 'json', ...opts.args];
  const exe = resolveClaudePath(opts.claudePath);
  // A real .exe needs no shell; the npm "claude" shim on Windows is a .cmd and does.
  const useShell = process.platform === 'win32' && !exe.toLowerCase().endsWith('.exe');
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, {
      cwd: opts.cwd,
      shell: useShell,
      env: process.env,
      windowsHide: true,
    });
    let out = '';
    let err = '';
    child.stdout.on('data', d => (out += d));
    child.stderr.on('data', d => (err += d));
    child.on('error', e => reject(new Error(`Could not start "${opts.claudePath}": ${e.message}. Set forkSync.claudePath.`)));
    const onAbort = () => child.kill();
    opts.signal?.addEventListener('abort', onAbort);
    child.on('close', code => {
      opts.signal?.removeEventListener('abort', onAbort);
      if (opts.signal?.aborted) return reject(new Error('Cancelled'));
      const parsed = parseJsonResult(out);
      if (parsed) return resolve(parsed);
      if (code !== 0) return reject(new Error(err.trim() || out.trim() || `claude exited with code ${code}`));
      resolve({ text: out.trim(), isError: false });
    });
    child.stdin.end(opts.input, 'utf8');
  });
}

function parseJsonResult(out: string): ClaudeResult | undefined {
  // --output-format json prints one object; take the last JSON line in case anything precedes it.
  const lines = out.trim().split('\n').reverse();
  for (const l of lines) {
    try {
      const o = JSON.parse(l);
      if (o && typeof o === 'object' && ('result' in o || 'session_id' in o)) {
        return { text: String(o.result ?? ''), sessionId: o.session_id, isError: !!o.is_error };
      }
    } catch {
      /* keep looking */
    }
  }
  return undefined;
}
