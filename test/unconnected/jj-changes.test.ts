// Guards: added and removed lines in jj repositories (not connected yet).
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { getJjChangeCounts } from '../../src/utils/jj';

const originalPath = process.env.PATH;
let root: string;

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cxs-jj-')));
  fs.symlinkSync(path.join(import.meta.dir, '../fixtures/jj'), path.join(root, 'jj'));
  process.env.PATH = `${root}:/usr/bin:/bin`;
});

afterEach(() => {
  if (originalPath === undefined) delete process.env.PATH;
  else process.env.PATH = originalPath;
  fs.rmSync(root, { recursive: true, force: true });
});

describe.skipIf(process.platform === 'win32')('jj change counts', () => {
  it('asks jj, without colour, in the session directory', () => {
    expect(getJjChangeCounts({ data: { cwd: root } } as any)).toEqual({ insertions: 7, deletions: 3 });
    expect(fs.readFileSync(path.join(root, 'args'), 'utf8')).toBe('--color=never diff --stat\n');
    expect(fs.readFileSync(path.join(root, 'cwd'), 'utf8')).toBe(`${root}\n`);
  });

  it('counts nothing when jj fails', () => {
    fs.writeFileSync(path.join(root, 'fail'), '');

    expect(getJjChangeCounts({ data: { cwd: root } } as any)).toEqual({ insertions: 0, deletions: 0 });
    expect(fs.readFileSync(path.join(root, 'args'), 'utf8')).toBe('--color=never diff --stat\n');
  });
});
