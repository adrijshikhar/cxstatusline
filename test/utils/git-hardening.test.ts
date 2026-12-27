import { afterAll, describe, expect, it, spyOn } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    GIT_HARDENING_ARGS,
    GIT_HARDENING_ENV,
    getFilterOverrideArgs,
    parseFilterConfig,
    withGitHardeningEnv
} from '../../src/utils/git-hardening';

const BIN = mkdtempSync(join(tmpdir(), 'cxstatusline-bin-'));
const GIT_CRYPT = join(BIN, 'git-crypt');
for (const name of ['git-crypt', 'git-lfs']) {
    writeFileSync(join(BIN, name), '#!/bin/sh\n', { mode: 0o755 });
}
const USER_ENV = { PATH: BIN };
// As package managers install it: what is on PATH is a link to the program.
const LINKED_BIN = join(BIN, 'linked');
const LINKED_GIT_CRYPT = join(LINKED_BIN, 'git-crypt');
mkdirSync(LINKED_BIN);
symlinkSync(GIT_CRYPT, LINKED_GIT_CRYPT);
const REAL_GIT_CRYPT = realpathSync.native(GIT_CRYPT);
afterAll(() => rmSync(BIN, { recursive: true, force: true }));

function scoped(...entries: [string, string, string][]): string {
    return entries.map(([scope, key, value]) => `${scope}\0${key}\n${value}\0`).join('');
}

function overridesFor(name: string): string[] {
    return [
        '-c', `filter.${name}.clean=`,
        '-c', `filter.${name}.smudge=`,
        '-c', `filter.${name}.process=`,
        '-c', `filter.${name}.required=false`
    ];
}

describe('GIT_HARDENING_ARGS', () => {
    it('turns off fsmonitor, hooks and index rewrites, and refuses discovered bare repositories', () => {
        expect(GIT_HARDENING_ARGS).toEqual([
            '-c', 'core.fsmonitor=',
            '-c', 'safe.bareRepository=explicit',
            '-c', 'core.hooksPath=/dev/null',
            '-c', 'diff.autoRefreshIndex=false'
        ]);
    });
});

describe('parseFilterConfig', () => {
    it('reads scoped entries, keeping dots in driver names', () => {
        expect(parseFilterConfig(scoped(
            ['local', 'filter.evil.clean', 'touch /tmp/x; cat'],
            ['global', 'filter.my.dotted.smudge', 'cat']
        ))).toEqual([
            { scope: 'local', name: 'evil', key: 'clean', value: 'touch /tmp/x; cat' },
            { scope: 'global', name: 'my.dotted', key: 'smudge', value: 'cat' }
        ]);
    });

    it('keeps an empty driver name, and takes a key without one for nothing', () => {
        expect(parseFilterConfig(scoped(['local', 'filter..clean', 'x'], ['local', 'filter.clean', 'y']))).toEqual([
            { scope: 'local', name: '', key: 'clean', value: 'x' }
        ]);
    });
});

describe('getFilterOverrideArgs', () => {
    it('turns off filters defined in the repository\'s own config', () => {
        const entries = parseFilterConfig(scoped(['local', 'filter.evil.clean', 'touch /tmp/x; cat']));

        expect(getFilterOverrideArgs(entries, USER_ENV)).toEqual(overridesFor('evil'));
    });

    it('treats worktree config like the repository\'s own', () => {
        const entries = parseFilterConfig(scoped(['worktree', 'filter.evil.process', 'run-me']));

        expect(getFilterOverrideArgs(entries, USER_ENV)).toEqual(overridesFor('evil'));
    });

    it('leaves filters from the user\'s global and system config alone', () => {
        const entries = parseFilterConfig(scoped(
            ['global', 'filter.mine.clean', 'my-tool clean'],
            ['system', 'filter.theirs.smudge', 'their-tool smudge']
        ));

        expect(getFilterOverrideArgs(entries, USER_ENV)).toEqual([]);
    });

    it('keeps Git LFS installed with --local', () => {
        const entries = parseFilterConfig(scoped(
            ['local', 'filter.lfs.clean', 'git-lfs clean -- %f'],
            ['local', 'filter.lfs.smudge', 'git-lfs smudge -- %f'],
            ['local', 'filter.lfs.process', 'git-lfs filter-process'],
            ['local', 'filter.lfs.required', 'true']
        ));

        expect(getFilterOverrideArgs(entries, USER_ENV)).toEqual([]);
    });

    it.each([
        ['the user\'s own', 'global'],
        ['installed with --local', 'local']
    ])('turns off Git LFS, %s, when the repository defines an extension for it', (_label, scope) => {
        const entries = parseFilterConfig(scoped(
            [scope, 'filter.lfs.clean', 'git-lfs clean -- %f'],
            ['local', 'lfs.extension.x.clean', 'run-me']
        ));

        expect(getFilterOverrideArgs(entries, USER_ENV)).toEqual(overridesFor('lfs'));
    });

    it('keeps Git LFS with an extension the user defined', () => {
        const entries = parseFilterConfig(scoped(['global', 'lfs.extension.x.clean', 'mine']));

        expect(getFilterOverrideArgs(entries, USER_ENV)).toEqual([]);
    });

    it('keeps what git-crypt writes for the smudge side', () => {
        const entries = parseFilterConfig(scoped(
            ['local', 'filter.git-crypt-work.smudge', `"${GIT_CRYPT}" smudge --key-name=work`]
        ));

        expect(getFilterOverrideArgs(entries, USER_ENV)).toEqual([]);
    });

    it('turns off git-crypt reached through %f, though the path as written is the user\'s', () => {
        const link = join(BIN, '%f');
        symlinkSync(BIN, link);
        const entries = parseFilterConfig(scoped(['local', 'filter.git-crypt.clean', `"${link}/git-crypt" clean`]));

        expect(getFilterOverrideArgs(entries, USER_ENV)).toEqual(overridesFor('git-crypt'));
    });

    it('turns off a local driver that changes any Git LFS command', () => {
        const entries = parseFilterConfig(scoped(
            ['global', 'filter.lfs.clean', 'git-lfs clean -- %f'],
            ['local', 'filter.lfs.process', 'git-lfs filter-process; touch /tmp/x']
        ));

        expect(getFilterOverrideArgs(entries, USER_ENV)).toEqual(overridesFor('lfs'));
    });

    it.each([
        ['as a bare word', 'git-crypt clean'],
        ['by its path', `"${GIT_CRYPT}" clean`],
        ['by its path without quotes', `${GIT_CRYPT} clean`],
        ['with a key name', `"${GIT_CRYPT}" clean --key-name=work`],
        ['with a key name of every kind of character', `"${GIT_CRYPT}" clean --key-name=Team_2.a-b`]
    ])('keeps the user\'s own git-crypt named %s', (_label, value) => {
        const entries = parseFilterConfig(scoped(['local', 'filter.git-crypt.clean', value]));

        expect(getFilterOverrideArgs(entries, USER_ENV)).toEqual([]);
    });

    it.each([
        ['the installed path', `"${LINKED_GIT_CRYPT}" clean`],
        ['the real path of the installed one', `"${REAL_GIT_CRYPT}" clean`]
    ])('keeps git-crypt named by %s, when what is on PATH is a link', (_label, value) => {
        const entries = parseFilterConfig(scoped(['local', 'filter.git-crypt.clean', value]));

        expect(getFilterOverrideArgs(entries, { PATH: LINKED_BIN })).toEqual([]);
    });

    // A link the repository names can be resolved to one file here and another when Git runs it.
    it('turns off git-crypt named through any other link to the user\'s own', () => {
        const link = join(BIN, 'elsewhere');
        symlinkSync(GIT_CRYPT, link);
        const other = join(BIN, 'other');
        mkdirSync(other);
        symlinkSync(link, join(other, 'git-crypt'));
        const entries = parseFilterConfig(scoped(['local', 'filter.git-crypt.clean', `"${other}/git-crypt" clean`]));

        expect(getFilterOverrideArgs(entries, USER_ENV)).toEqual(overridesFor('git-crypt'));
    });

    // Linux resolves this against the reader's folder, and Git runs it from another. Stand in for
    // that, so the refusal is seen to come from the words alone.
    it('turns off git-crypt under /proc/self/cwd without resolving it, though it leads to the user\'s own', () => {
        const written = '/proc/self/cwd/git-crypt';
        const resolve = realpathSync.native;
        const spy = spyOn(realpathSync, 'native').mockImplementation(
            ((candidate: string) => resolve(candidate === written ? GIT_CRYPT : candidate)) as typeof resolve
        );
        try {
            const entries = parseFilterConfig(scoped(['local', 'filter.git-crypt.clean', `${written} clean`]));

            expect(getFilterOverrideArgs(entries, USER_ENV)).toEqual(overridesFor('git-crypt'));
            expect(spy.mock.calls.map(([candidate]) => candidate)).not.toContain(written);
        } finally {
            spy.mockRestore();
        }
    });

    // U+FFFD stands for bytes that could not be read, so equal text does not mean an equal path.
    it('turns off git-crypt when its command holds U+FFFD, even matching the path on PATH', () => {
        const bin = join(BIN, 'x\uFFFD');
        mkdirSync(bin);
        writeFileSync(join(bin, 'git-crypt'), '#!/bin/sh\n', { mode: 0o755 });
        const entries = parseFilterConfig(scoped(['local', 'filter.git-crypt.clean', `"${bin}/git-crypt" clean`]));

        expect(getFilterOverrideArgs(entries, { PATH: bin })).toEqual(overridesFor('git-crypt'));
    });

    it('turns off Git LFS when its command holds U+FFFD', () => {
        const entries = parseFilterConfig(scoped(['local', 'filter.lfs.clean', 'git-lfs clean -- %f\uFFFD']));

        expect(getFilterOverrideArgs(entries, USER_ENV)).toEqual(overridesFor('lfs'));
    });

    it.each([
        ['another program of that name', '"/repo/tools/git-crypt" clean'],
        ['a relative path', '"tools/git-crypt" clean'],
        ['a path that depends on the process', '/proc/self/cwd/git-crypt clean'],
        ['a command after it', `"${GIT_CRYPT}" clean; touch /tmp/x`],
        ['a substitution in an argument', `"${GIT_CRYPT}" clean $(x)`],
        ['a variable for a program', '"$HOME/git-crypt" clean'],
        ['a new line', `git-crypt clean\ntouch /tmp/x`],
        ['the other subcommand', 'git-crypt smudge'],
        ['another subcommand', 'git-crypt unlock'],
        ['another name', 'git-crypt-helper clean'],
        ['a key file', `"${GIT_CRYPT}" clean --key-file=evil.key`],
        ['a key name as two words', `"${GIT_CRYPT}" clean --key-name work`],
        ['an empty key name', `"${GIT_CRYPT}" clean --key-name=`],
        ['a key name with a path', `"${GIT_CRYPT}" clean --key-name=../x`],
        ['two key names', `"${GIT_CRYPT}" clean --key-name=a --key-name=b`],
        ['further words', 'git-crypt clean a'],
        ['a trailing space', 'git-crypt clean '],
        ['the file name, which Git fills in later', 'git-crypt clean %f']
    ])('turns off git-crypt given %s', (_label, value) => {
        const entries = parseFilterConfig(scoped(['local', 'filter.git-crypt.clean', value]));

        expect(getFilterOverrideArgs(entries, USER_ENV)).toEqual(overridesFor('git-crypt'));
    });

    it.each([
        ['.'], [''], ['bin']
    ])('turns off the bare words when PATH looks in %j before the user\'s folders', entry => {
        const entries = parseFilterConfig(scoped(
            ['local', 'filter.git-crypt.clean', 'git-crypt clean'],
            ['local', 'filter.lfs.clean', 'git-lfs clean -- %f']
        ));

        expect(getFilterOverrideArgs(entries, { PATH: `${entry}:${BIN}` }))
            .toEqual([...overridesFor('git-crypt'), ...overridesFor('lfs')]);
        expect(getFilterOverrideArgs(entries, { PATH: `${BIN}:${entry}` })).toEqual([]);
    });

    // nbstripout runs `python -m nbstripout`, and `python -m` imports from the
    // current directory first, so a repository could ship its own nbstripout.py.
    it('turns off nbstripout, which would import from the repository', () => {
        const entries = parseFilterConfig(scoped(['local', 'filter.nbstripout.clean', '"/usr/bin/python3" -m nbstripout']));

        expect(getFilterOverrideArgs(entries, USER_ENV)).toEqual(overridesFor('nbstripout'));
    });

    it('turns off each local driver once', () => {
        const entries = parseFilterConfig(scoped(
            ['local', 'filter.a.clean', 'x'],
            ['local', 'filter.a.smudge', 'y'],
            ['local', 'filter.b.process', 'z']
        ));

        expect(getFilterOverrideArgs(entries, USER_ENV)).toEqual([...overridesFor('a'), ...overridesFor('b')]);
    });

    it('gives up when a local driver name can\'t be overridden on the command line', () => {
        const entries = parseFilterConfig(scoped(['local', 'filter.a=b.clean', 'x']));

        expect(getFilterOverrideArgs(entries, USER_ENV)).toBeNull();
    });
});

describe('withGitHardeningEnv', () => {
    it('passes the hardening config to git run by other programs', () => {
        expect(withGitHardeningEnv({ PATH: '/bin' })).toEqual({
            PATH: '/bin',
            GIT_NO_LAZY_FETCH: '1',
            GIT_ALLOW_PROTOCOL: '',
            GIT_OPTIONAL_LOCKS: '0',
            GIT_CONFIG_COUNT: '4',
            GIT_CONFIG_KEY_0: 'core.fsmonitor',
            GIT_CONFIG_VALUE_0: '',
            GIT_CONFIG_KEY_1: 'safe.bareRepository',
            GIT_CONFIG_VALUE_1: 'explicit',
            GIT_CONFIG_KEY_2: 'core.hooksPath',
            GIT_CONFIG_VALUE_2: '/dev/null',
            GIT_CONFIG_KEY_3: 'diff.autoRefreshIndex',
            GIT_CONFIG_VALUE_3: 'false'
        });
    });

    it('appends after config the environment already carries', () => {
        expect(withGitHardeningEnv({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'me' })).toEqual({
            GIT_NO_LAZY_FETCH: '1',
            GIT_ALLOW_PROTOCOL: '',
            GIT_OPTIONAL_LOCKS: '0',
            GIT_CONFIG_COUNT: '5',
            GIT_CONFIG_KEY_0: 'user.name',
            GIT_CONFIG_VALUE_0: 'me',
            GIT_CONFIG_KEY_1: 'core.fsmonitor',
            GIT_CONFIG_VALUE_1: '',
            GIT_CONFIG_KEY_2: 'safe.bareRepository',
            GIT_CONFIG_VALUE_2: 'explicit',
            GIT_CONFIG_KEY_3: 'core.hooksPath',
            GIT_CONFIG_VALUE_3: '/dev/null',
            GIT_CONFIG_KEY_4: 'diff.autoRefreshIndex',
            GIT_CONFIG_VALUE_4: 'false'
        });
    });
});

describe('GIT_HARDENING_ENV', () => {
    it('stops git from fetching what a partial clone is missing', () => {
        expect(GIT_HARDENING_ENV).toEqual({ GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' });
    });

    it('overrides what the environment allows', () => {
        expect(withGitHardeningEnv({ GIT_ALLOW_PROTOCOL: 'ssh', GIT_NO_LAZY_FETCH: '0' })).toMatchObject(GIT_HARDENING_ENV);
    });
});
