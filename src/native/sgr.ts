import { keepSgrOnly } from '../utils/ansi';

export interface Style { readonly fg?: string; readonly bg?: string; readonly bold?: true; readonly italic?: true; readonly underline?: true; readonly dim?: true }
export interface Run { readonly text: string; readonly style: Style }

/** Stands where the footer shares out spare columns. Widget text has no control characters, so none can fake it. */
export const FLEX_MARKER = '\u0001';

const NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
// Codex has no names for the bright colours: these are COLOR_MAP's truecolor values for them.
const BRIGHT = ['#555753', '#ef2929', '#8ae234', '#fce94f', '#729fcf', '#ad7fa8', '#34e2e2', '#eeeeec'];
const CUBE = [0, 95, 135, 175, 215, 255];
// What keepSgrOnly leaves: every escape in its result is one of these.
const SGR = /(\x1b\[[^\x40-\x7e]*m)/;

const hex = (...channels: number[]): string => '#' + channels.map(value => value.toString(16).padStart(2, '0')).join('');

function paletteColor(index: number): string | undefined {
    if (index < 8)
        return NAMES[index];
    if (index < 16)
        return BRIGHT[index - 8];
    if (index < 232) {
        const cube = index - 16;
        return hex(CUBE[Math.floor(cube / 36)]!, CUBE[Math.floor(cube / 6) % 6]!, CUBE[cube % 6]!);
    }
    const grey = 8 + 10 * (index - 232);
    return index < 256 ? hex(grey, grey, grey) : undefined;
}

/** The colour of a 38, 48 or 58 code, and how many numbers after it belong to it. */
function extendedColor(codes: readonly number[], at: number): { color?: string | undefined; used: number } {
    const [mode, ...values] = codes.slice(at + 1, at + 5);
    if (mode === 5)
        return { color: values[0] === undefined ? undefined : paletteColor(values[0]), used: 2 };
    const channels = values.filter(value => value >= 0 && value <= 255);
    return { color: mode === 2 && channels.length === 3 ? hex(...channels) : undefined, used: 4 };
}

function applyCode(style: Style, code: number): Style {
    if (code === 0)
        return {};
    if (code === 1)
        return { ...style, bold: true };
    if (code === 2)
        return { ...style, dim: true };
    if (code === 3)
        return { ...style, italic: true };
    if (code === 4)
        return { ...style, underline: true };
    if (code === 22)
        return { ...style, bold: undefined, dim: undefined };
    if (code === 23)
        return { ...style, italic: undefined };
    if (code === 24)
        return { ...style, underline: undefined };
    if (code === 39)
        return { ...style, fg: undefined };
    if (code === 49)
        return { ...style, bg: undefined };
    if (code >= 30 && code <= 37)
        return { ...style, fg: NAMES[code - 30] };
    if (code >= 40 && code <= 47)
        return { ...style, bg: NAMES[code - 40] };
    if (code >= 90 && code <= 97)
        return { ...style, fg: BRIGHT[code - 90] };
    if (code >= 100 && code <= 107)
        return { ...style, bg: BRIGHT[code - 100] };
    return style;
}

function applySgr(style: Style, parameters: string): Style {
    const codes = parameters.split(';').map(Number);
    let next = style;
    for (let i = 0; i < codes.length; i++) {
        const code = codes[i]!;
        if (code !== 38 && code !== 48 && code !== 58) {
            next = applyCode(next, code);
            continue;
        }
        // 58 is the underline colour: skipped, but its numbers must not be read as codes.
        const { color, used } = extendedColor(codes, i);
        if (color && code !== 58)
            next = code === 38 ? { ...next, fg: color } : { ...next, bg: color };
        i += used;
    }
    return next;
}

export function sameStyle(a: Style, b: Style): boolean {
    return a.fg === b.fg && a.bg === b.bg && a.bold === b.bold
        && a.italic === b.italic && a.underline === b.underline && a.dim === b.dim;
}

/** A finished ANSI row as styled runs; colours are Codex's names or "#rrggbb". */
export function parseSgr(line: string): Run[] {
    // A lone surrogate is not valid JSON to Codex.
    const clean = keepSgrOnly(line, FLEX_MARKER).replace(/\p{Surrogate}/gu, '\ufffd');
    const runs: Run[] = [];
    let style: Style = {};
    clean.split(SGR).forEach((part, index) => {
        // split() with a captured group puts the sequences at the odd places.
        if (index % 2) {
            style = applySgr(style, part.slice(2, -1));
            return;
        }
        if (!part)
            return;
        const last = runs[runs.length - 1];
        if (last && sameStyle(last.style, style))
            runs[runs.length - 1] = { text: last.text + part, style };
        else
            runs.push({ text: part, style });
    });
    return runs;
}
