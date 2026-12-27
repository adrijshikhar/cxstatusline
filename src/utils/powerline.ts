import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { resolveExecutable } from './executable-path';
import { sanitizeTerminalText } from './terminal-sanitize';

export const FONTS_URL = 'https://github.com/powerline/fonts';
// One fixed commit: its install.sh runs on the user's machine, so a later change there must not.
const FONTS_COMMIT = 'a029626780dd4af32f15a3e708a5b00528c22f1d';

// File names on disk and family names from fc-list
const POWERLINE_FONT = /powerline|nerd ?font|meslo.*lg|cascadia.*code.*pl/i;

function run(file: string, args: string[], timeout: number, env = process.env): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile(file, args, { env, timeout, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
            if (error)
                reject(error);
            else
                resolve(stdout);
        });
    });
}

function filesIn(directory: string): string[] {
    try {
        return fs.readdirSync(directory);
    } catch {
        return [];
    }
}

/** Heuristic only: the terminal still decides which font it draws with. */
export async function hasPowerlineFont(): Promise<boolean> {
    const home = os.homedir();
    const directories = os.platform() === 'darwin'
        ? [path.join(home, 'Library', 'Fonts'), '/Library/Fonts']
        : [path.join(home, '.local', 'share', 'fonts'), path.join(home, '.fonts'), '/usr/share/fonts', '/usr/local/share/fonts'];
    if (directories.some(directory => filesIn(directory).some(file => POWERLINE_FONT.test(file))))
        return true;
    // Linux keeps most fonts in folders below those
    try {
        return POWERLINE_FONT.test(await run(resolveExecutable('fc-list'), [], 5_000));
    } catch {
        return false;
    }
}

export async function installPowerlineFonts(): Promise<{ success: boolean; message: string }> {
    if (os.platform() !== 'darwin' && os.platform() !== 'linux')
        return { success: false, message: `Not available on this system. You can install the fonts yourself: ${FONTS_URL}` };

    // A Git hook sets GIT_DIR and GIT_WORK_TREE: the download would replace the user's project
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_') || name.startsWith('GIT_SSL_')));
    let folder: string | undefined;
    try {
        // A new folder only this account can use: os.tmpdir() is shared on Linux, and a folder another
        // account created first would let it swap install.sh between the download and running it
        folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cxstatusline-powerline-fonts-'));
        const git = ['-C', folder];
        for (const args of [['init', '-q'], ['fetch', '-q', '--depth=1', `${FONTS_URL}.git`, FONTS_COMMIT], ['checkout', '-q', 'FETCH_HEAD']])
            await run(resolveExecutable('git'), [...git, ...args], 120_000, { ...env, GIT_TERMINAL_PROMPT: '0' });
        // The script creates the folder on Linux only
        if (os.platform() === 'darwin')
            fs.mkdirSync(path.join(os.homedir(), 'Library', 'Fonts'), { recursive: true });
        await run('/bin/sh', [path.join(folder, 'install.sh')], 120_000, env);
        return { success: true, message: 'Powerline fonts installed. Restart your terminal and choose one of them in its settings, such as "Meslo LG S for Powerline".' };
    } catch (error) {
        const { code, message, path: missing } = error as NodeJS.ErrnoException;
        return {
            success: false,
            message: code === 'ENOENT' && missing === 'git'
                ? 'Installing the fonts needs Git. Install Git and try again.'
                : `Could not install the fonts: ${sanitizeTerminalText(message).trim()}\nYou can install them yourself: ${FONTS_URL}`
        };
    } finally {
        try {
            if (folder)
                fs.rmSync(folder, { recursive: true, force: true });
        } catch {
            // A leftover in the temporary folder must not hide how the installation went
        }
    }
}
