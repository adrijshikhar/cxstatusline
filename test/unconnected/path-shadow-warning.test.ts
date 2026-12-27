// Guards: the warning when another copy comes first on the PATH (not connected yet).
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  getCommandResolutionPaths,
  inspectGlobalCommandResolution,
  isPathInsideDir,
} from '../../src/utils/global-command-resolution';
import { getPackageManagerExecutable, getPackageManagerShellOptions } from '../../src/utils/package-manager-executable';

const originalPath = process.env.PATH;
let root: string;

function program(dir: string, name: string, script = ''): string {
  fs.mkdirSync(path.join(root, dir), { recursive: true });
  const file = path.join(root, dir, name);
  fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return file;
}

function install(dir: string): string {
  return program(dir, 'cxstatusline');
}

// Nothing but these folders: a copy installed on this machine must not count, nor its package managers run.
function usePath(...dirs: string[]): void {
  fs.symlinkSync(Bun.which('which')!, path.join(root, 'tools', 'which'));
  process.env.PATH = ['tools', ...dirs].map((dir) => path.join(root, dir)).join(':');
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cxs-path-'));
  program('tools', 'npm', 'echo "${0%/tools/npm}/npm"');
  program('tools', 'bun', 'echo "${0%/tools/bun}/bun/bin"');
});

afterEach(() => {
  if (originalPath === undefined) delete process.env.PATH;
  else process.env.PATH = originalPath;
  fs.rmSync(root, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('another copy on the PATH', () => {
  it('lists every copy in the order the shell would pick them', () => {
    const first = program('one', 'fake-statusline');
    const second = program('two', 'fake-statusline');
    usePath('one', 'two');

    expect(getCommandResolutionPaths('fake-statusline')).toEqual([first, second]);
  });

  it('says nothing about a single copy in the global bin directory', () => {
    install('npm/bin');
    usePath('npm/bin');

    expect(inspectGlobalCommandResolution('npm').warning).toBeNull();
  });

  it('warns about a second copy and names the one that wins', () => {
    const first = install('other');
    const second = install('bun/bin');
    usePath('other', 'bun/bin');

    const result = inspectGlobalCommandResolution('bun');

    expect(result.firstResolvedPath).toBe(first);
    expect(result.warning).toBe(`⚠ Multiple cxstatusline programs are on PATH. The first one runs: ${first}.\nOther matches: ${second}`);
  });

  it('warns when the only copy is not the one the package manager installs', () => {
    install('other');
    usePath('other');

    expect(inspectGlobalCommandResolution('bun').warning).toContain(`outside the bun global bin directory (${root}/bun/bin)`);
  });

  it('leaves out the temporary copy of a bunx run', () => {
    install('bunx-501-cxstatusline@latest/node_modules/.bin');
    install('npm/bin');
    usePath('bunx-501-cxstatusline@latest/node_modules/.bin', 'npm/bin');

    expect(inspectGlobalCommandResolution('npm').warning).toBeNull();
  });

  it('warns when there is no copy at all', () => {
    usePath();

    const result = inspectGlobalCommandResolution('npm');

    expect(result.resolvedPaths).toEqual([]);
    expect(result.warning).toBe('⚠ cxstatusline is not on PATH. Restart your shell or update PATH if it does not start.');
  });
});

describe('path and program names', () => {
  it('matches a Windows directory with its WSL spelling, but not a sibling', () => {
    expect(isPathInsideDir('/mnt/c/Users/Alice/npm/tool', 'C:\\Users\\Alice\\npm')).toBe(true);
    expect(isPathInsideDir('/usr/local/bin-old/tool', '/usr/local/bin')).toBe(false);
  });

  it('runs the npm shim through a shell on Windows only', () => {
    expect(getPackageManagerExecutable('npm', 'win32')).toBe('npm.cmd');
    expect(getPackageManagerExecutable('npm', 'linux')).toBe('npm');
    expect(getPackageManagerExecutable('bun', 'win32')).toBe('bun');
    expect(getPackageManagerShellOptions('npm.cmd', 'win32')).toEqual({ shell: true });
    expect(getPackageManagerShellOptions('npm', 'linux')).toEqual({});
  });
});
