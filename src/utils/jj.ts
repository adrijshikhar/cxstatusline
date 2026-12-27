import { execFileSync } from 'node:child_process';

import type { RenderContext } from '../types/RenderContext';
import { resolveExecutable } from './executable-path';
import { resolveGitCwd } from './git';

const JJ_COMMAND_TIMEOUT_MS = 5_000;

export function runJjArgs(args: string[], context: RenderContext): string | null {
  try {
    const cwd = resolveGitCwd(context);
    // ui.color = "always" in the user's jj config colors jj's output even
    // into a pipe, and its codes would override the widget's own colors
    // Without colours: jj's settings may switch them on, and the text can reach the terminal.
    const output = execFileSync(resolveExecutable('jj'), ['--color=never', ...args], {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: JJ_COMMAND_TIMEOUT_MS,
      windowsHide: true,
      ...(cwd ? { cwd } : {}),
    }).trimEnd();

    return output.length > 0 ? output : null;
  } catch {
    return null;
  }
}

export function isInsideJjRepo(context: RenderContext): boolean {
  return runJjArgs(['root'], context) !== null;
}
