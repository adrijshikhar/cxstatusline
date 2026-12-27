// Guards: added and removed lines in jj repositories (not connected yet).
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { getJjChangeCounts } from '../../src/utils/jj';

const originalPath = process.env.PATH;
let root: string;

function fakeJj(script: string): void {
  fs.writeFileSync(path.join(root, 'jj'), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
}

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cxs-jj-')));
  process.env.PATH = `${root}:/usr/bin:/bin`;
});

afterEach(() => {
  if (originalPath === undefined) delete process.env.PATH;
  else process.env.PATH = originalPath;
  fs.rmSync(root, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('jj change counts', () => {
  it('asks jj, without colour, in the session directory', () => {
    fakeJj(`echo "$*" > "\${0%/*}/args"; pwd > "\${0%/*}/cwd"; echo '2 files changed, 7 insertions(+), 3 deletions(-)'`);

    expect(getJjChangeCounts({ data: { cwd: root } } as any)).toEqual({ insertions: 7, deletions: 3 });
    expect(fs.readFileSync(path.join(root, 'args'), 'utf8')).toBe('--color=never diff --stat\n');
    expect(fs.readFileSync(path.join(root, 'cwd'), 'utf8')).toBe(`${root}\n`);
  });

  it('counts nothing when jj fails', () => {
    fakeJj(`echo '1 file changed, 9 insertions(+), 9 deletions(-)'; exit 1`);

    expect(getJjChangeCounts({ data: { cwd: root } } as any)).toEqual({ insertions: 0, deletions: 0 });
  });
});
