// Guards: opening GitHub from the menu (not connected yet).
import * as childProcess from 'node:child_process';
import * as os from 'node:os';
import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from 'bun:test';
import { openExternalUrl } from '../../src/utils/open-url';

const URL = 'https://github.com/adrijshikhar/cxstatusline';
// Both are replaced in every test, so no browser can open.
let spawn: Mock<any>;
let platform: Mock<any>;

beforeEach(() => {
  spawn = spyOn(childProcess, 'spawnSync').mockReturnValue({ status: 0 } as any);
  platform = spyOn(os, 'platform').mockReturnValue('darwin');
});

afterEach(() => {
  spawn.mockRestore();
  platform.mockRestore();
});

const commands = () => spawn.mock.calls.map((call) => [call[0], call[1]]);

describe('opening a web page', () => {
  it.each([
    ['darwin', 'open', [URL]],
    ['win32', 'cmd', ['/c', 'start', '', URL]],
    ['linux', 'xdg-open', [URL]],
  ] as const)('uses the system opener on %s', (name, command, args) => {
    platform.mockReturnValue(name);

    expect(openExternalUrl(URL)).toEqual({ success: true });
    expect(commands()).toEqual([[command, [...args]]]);
  });

  it('tries gio when xdg-open fails on Linux', () => {
    platform.mockReturnValue('linux');
    spawn.mockReturnValueOnce({ status: 1 } as any);

    expect(openExternalUrl(URL)).toEqual({ success: true });
    expect(commands()).toEqual([['xdg-open', [URL]], ['gio', ['open', URL]]]);
  });

  it('reports why nothing opened', () => {
    platform.mockReturnValue('linux');
    spawn.mockReturnValue({ status: 2 } as any);

    expect(openExternalUrl(URL)).toEqual({
      success: false,
      error: 'xdg-open failed: Command exited with status 2; gio open failed: Command exited with status 2',
    });
  });

  it('reports an opener that is missing', () => {
    spawn.mockReturnValue({ error: new Error('spawn open ENOENT') } as any);

    expect(openExternalUrl(URL)).toEqual({ success: false, error: 'spawn open ENOENT' });
  });

  it('says so on a system it has no opener for', () => {
    platform.mockReturnValue('freebsd');

    expect(openExternalUrl(URL)).toEqual({ success: false, error: 'Unsupported platform: freebsd' });
    expect(commands()).toEqual([]);
  });

  it.each([
    ['file:///tmp/x', 'Only http(s) URLs are supported'],
    ['not a url', 'Invalid URL'],
  ])('refuses %s without running anything', (url, error) => {
    expect(openExternalUrl(url)).toEqual({ success: false, error });
    expect(commands()).toEqual([]);
  });
});
