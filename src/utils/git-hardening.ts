import * as fs from 'node:fs';
import * as path from 'node:path';

// A repository's own config can make git run programs: core.fsmonitor on any
// command that reads the work tree, filter drivers when status or diff re-reads
// a changed file, and hooks when diff saves the timestamps it has just checked.
// The status line runs git wherever the session's directory is, including
// inside a project just downloaded, so it must not run what that project's
// .git folder asks for.
//
// These turn off fsmonitor (an empty value means "off" to every git version),
// stop git from using a bare repository it found by searching upward, which
// could otherwise set any of this from inside a project folder, and turn off
// hooks. core.hooksPath does not cover hooks the config itself defines
// (hook.<name>.command), so diff is also told not to write the index, which is
// all that our commands could fire a hook by.
const GIT_HARDENING_CONFIG: [string, string][] = [
    ['core.fsmonitor', ''],
    ['safe.bareRepository', 'explicit'],
    ['core.hooksPath', '/dev/null'],
    ['diff.autoRefreshIndex', 'false']
];

export const GIT_HARDENING_ARGS = GIT_HARDENING_CONFIG.flatMap(([key, value]) => ['-c', `${key}=${value}`]);

// A partial clone fetches what it is missing the moment a diff needs it, with
// whatever program its remote.<name>.uploadpack names, and no -c setting stops
// that. Either of these does; older Git knows only the second.
export const GIT_HARDENING_ENV = { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' };

export interface FilterConfigEntry {
    scope: string;
    name: string;
    key: string;
    value: string;
    lfsExtension?: true;
}

// What the status line asks git config for: the filter drivers, and the programs
// Git LFS runs besides its own.
export const FILTER_CONFIG_PATTERN = '^(filter|lfs\\.extension)\\.';
const LFS_EXTENSION_PREFIX = 'lfs.extension.';

// Scopes the repository itself controls; global and system config are the user's
const REPOSITORY_SCOPES = new Set(['local', 'worktree']);
const FILTER_COMMAND_KEYS = new Set(['clean', 'smudge', 'process']);

const GIT_LFS_COMMANDS: Record<string, string> = {
    clean: 'git-lfs clean -- %f',
    smudge: 'git-lfs smudge -- %f',
    process: 'git-lfs filter-process'
};

// What git-crypt writes: its own path in quotes, clean or smudge, and the key's name when it is not the default one.
// A single unquoted word is also taken. --key-file is not: it would let the repository choose the key.
const GIT_CRYPT_COMMAND = /^(?:"([^"]+)"|([^\s"']+)) (clean|smudge)(?: --key-name=[A-Za-z0-9._-]+)?$/;

// Git runs a filter through a shell, which reads these as more than themselves.
// Git itself fills in %f after this check, so a path with % is not the path that runs.
const SHELL_SPECIAL = /[%\\$`;&|<>()*?[\]{}~#\r\n]/;

function isExecutableFile(candidate: string): boolean {
    try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return fs.statSync(candidate).isFile();
    } catch {
        return false;
    }
}

// The user's own `name`. Relative and empty PATH entries mean whatever folder
// Git happens to be in, which the repository fills.
function findOnUserPath(name: string, env: NodeJS.ProcessEnv): string | null {
    const found = (env.PATH ?? '').split(path.delimiter)
        .filter(entry => path.isAbsolute(entry))
        .map(entry => path.join(entry, name))
        .find(isExecutableFile);
    return found ?? null;
}

// Whether the shell, looking the bare word up, stays out of the repository.
function isSafeBareWord(name: string, env: NodeJS.ProcessEnv): boolean {
    for (const entry of (env.PATH ?? '').split(path.delimiter)) {
        if (!path.isAbsolute(entry)) {
            return false;
        }
        if (isExecutableFile(path.join(entry, name))) {
            return true;
        }
    }
    return true;
}

// The .native form follows each symlink before a `..`, as running it would.
function realPath(candidate: string): string | null {
    try {
        return fs.realpathSync.native(candidate);
    } catch {
        return null;
    }
}

function isGitCryptCommand(key: string, value: string, env: NodeJS.ProcessEnv): boolean {
    const match = SHELL_SPECIAL.test(value) ? null : GIT_CRYPT_COMMAND.exec(value);
    const program = match?.[1] ?? match?.[2];
    if (!program || match?.[3] !== key) {
        return false;
    }
    if (program === 'git-crypt') {
        return isSafeBareWord(program, env);
    }

    // The words are compared, and what the repository wrote is never resolved: it can lead to one
    // file from here and to another from where Git runs it.
    const installed = findOnUserPath('git-crypt', env);
    return installed !== null && (program === installed || program === realPath(installed));
}

// Filters that tools install into a repository's own config, kept running so
// their files don't all show as changed. nbstripout isn't here: it runs
// `python -m nbstripout`, which imports from the repository folder first.
function isKnownFilterCommand(key: string, value: string, env: NodeJS.ProcessEnv): boolean {
    // U+FFFD stands for bytes that could not be read, so equal text is not the command Git runs.
    if (value.includes('\uFFFD')) {
        return false;
    }
    if (GIT_LFS_COMMANDS[key] === value) {
        return isSafeBareWord('git-lfs', env);
    }
    return isGitCryptCommand(key, value, env);
}

// `git config --show-scope -z --get-regexp` output: `<scope>\0<key>\n<value>\0`
// per entry.
export function parseFilterConfig(output: string): FilterConfigEntry[] {
    const fields = output.split('\0');
    const entries: FilterConfigEntry[] = [];

    for (let i = 0; i + 1 < fields.length; i += 2) {
        const scope = fields[i];
        const keyValue = fields[i + 1];
        if (!scope || !keyValue) {
            continue;
        }

        const newline = keyValue.indexOf('\n');
        const fullKey = newline === -1 ? keyValue : keyValue.slice(0, newline);
        const value = newline === -1 ? '' : keyValue.slice(newline + 1);
        const lastDot = fullKey.lastIndexOf('.');
        const lfsExtension = fullKey.startsWith(LFS_EXTENSION_PREFIX);
        const prefix = lfsExtension ? LFS_EXTENSION_PREFIX : 'filter.';
        // A name may be empty: `filter..clean` is the driver of `filter=`.
        if (!fullKey.startsWith(prefix) || lastDot < prefix.length) {
            continue;
        }

        entries.push({
            scope,
            name: fullKey.slice(prefix.length, lastDot),
            key: fullKey.slice(lastDot + 1),
            value,
            ...(lfsExtension ? { lfsExtension } : {})
        });
    }

    return entries;
}

/**
 * `-c` arguments that turn off every filter driver the repository's own config
 * defines, other than known tools' standard commands. null when a driver name
 * can't be given to `-c` exactly, so the caller can skip the command instead:
 * `=` would end it early, and U+FFFD stands for bytes that could not be read.
 */
export function getFilterOverrideArgs(
    entries: FilterConfigEntry[],
    env: NodeJS.ProcessEnv = process.env
): string[] | null {
    const own = entries.filter(entry => REPOSITORY_SCOPES.has(entry.scope) && FILTER_COMMAND_KEYS.has(entry.key));
    // An extension the repository defines is run by Git LFS, however Git LFS
    // itself was installed.
    const extended = own.some(entry => entry.lfsExtension);
    const names: string[] = extended ? ['lfs'] : [];

    for (const entry of own) {
        const known = isKnownFilterCommand(entry.key, entry.value, env)
            && !(extended && GIT_LFS_COMMANDS[entry.key] === entry.value);
        if (entry.lfsExtension || known || names.includes(entry.name)) {
            continue;
        }
        names.push(entry.name);
    }

    if (names.some(name => /[=\n\uFFFD]/.test(name))) {
        return null;
    }

    return names.flatMap(name => [
        '-c', `filter.${name}.clean=`,
        '-c', `filter.${name}.smudge=`,
        '-c', `filter.${name}.process=`,
        '-c', `filter.${name}.required=false`
    ]);
}

/**
 * The same hardening for git that other programs run (gh, glab), passed as
 * GIT_CONFIG_COUNT entries after any the environment already has.
 */
export function withGitHardeningEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const existing = Number.parseInt(env.GIT_CONFIG_COUNT ?? '0', 10);
    const start = Number.isNaN(existing) || existing < 0 ? 0 : existing;
    const hardened: NodeJS.ProcessEnv = { ...env, ...GIT_HARDENING_ENV, GIT_OPTIONAL_LOCKS: '0' };

    GIT_HARDENING_CONFIG.forEach(([key, value], offset) => {
        hardened[`GIT_CONFIG_KEY_${start + offset}`] = key;
        hardened[`GIT_CONFIG_VALUE_${start + offset}`] = value;
    });
    hardened.GIT_CONFIG_COUNT = String(start + GIT_HARDENING_CONFIG.length);

    return hardened;
}
