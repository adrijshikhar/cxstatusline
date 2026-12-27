import {
    FLEX_MARKER,
    parseSgr,
    sameStyle,
    type Run,
    type Style
} from './sgr';
import { getVisibleWidth } from '../utils/ansi';

export { FLEX_MARKER };

/** Codex's limits for a footer tree. Past any of them it stops the footer for the whole conversation. */
export const LIMITS = { nodes: 256, depth: 16, jsonBytes: 65_536, textBytes: 16_384 } as const;

export type UiNode = string | { readonly type: 'col' | 'row' | 'text' | 'spacer'; readonly props?: Readonly<Record<string, unknown>>; readonly children?: readonly UiNode[] };

/** One row's runs, split where the spacers go. */
type Segments = readonly (readonly Run[])[];

// A gradient colours every character, and each colour costs two nodes: the most colours a
// stretch may keep, tried in turn until the tree fits.
const COLOR_STEPS = [Infinity, 12, 6, 3, 1];
const DIM_GREY = '#808080';
// COLOR_MAP's truecolor values, needed to mix a named colour with grey.
const NAMED_HEX: Readonly<Record<string, string>> = {
    black: '#000000', red: '#cc0000', green: '#4e9a06', yellow: '#c4a000',
    blue: '#3465a4', magenta: '#75507b', cyan: '#06989a', white: '#d3d7cf'
};
// The footer has at most three rows; with this many spacers they stay far under the node limit.
const CUT_ROWS = 3;
const CUT_SPACERS = 8;
const ELLIPSIS = '…';
const SPACER: UiNode = { type: 'spacer' };
const segmenter = new Intl.Segmenter();

/** Counts as Codex does: every object and string is a node, and the root is at depth 0. */
export function withinLimits(tree: UiNode): boolean {
    const pending: { node: UiNode; depth: number }[] = [{ node: tree, depth: 0 }];
    let nodes = 0;
    let textBytes = 0;
    for (let next = pending.pop(); next; next = pending.pop()) {
        const { node, depth } = next;
        nodes++;
        if (nodes > LIMITS.nodes || depth > LIMITS.depth)
            return false;
        if (typeof node === 'string')
            textBytes += Buffer.byteLength(node);
        else
            for (const child of node.children ?? [])
                pending.push({ node: child, depth: depth + 1 });
    }
    return textBytes <= LIMITS.textBytes && Buffer.byteLength(JSON.stringify(tree)) <= LIMITS.jsonBytes;
}

function splitAtMarkers(runs: readonly Run[]): Run[][] {
    const segments: Run[][] = [[]];
    for (const { text, style } of runs) {
        text.split(FLEX_MARKER).forEach((part, index) => {
            if (index)
                segments.push([]);
            if (part)
                segments[segments.length - 1]!.push({ text: part, style });
        });
    }
    return segments;
}

const graphemes = (text: string): string[] => Array.from(segmenter.segment(text), part => part.segment);

/** Neighbouring runs that differ only in colour, as at most `limit` pieces of about equal width. */
function reduceStretch(stretch: readonly Run[], limit: number): readonly Run[] {
    if (stretch.length <= limit)
        return stretch;
    // Cut the joined text, so a grapheme that arrived in several colours comes back whole.
    const colorAt: Style[] = stretch.flatMap(run => Array<Style>(run.text.length).fill(run.style));
    let width = 0;
    const characters = Array.from(segmenter.segment(stretch.map(run => run.text).join('')), ({ segment, index }) => {
        const start = width;
        width += getVisibleWidth(segment);
        return { segment, style: colorAt[index]!, middle: (start + width) / 2 };
    });
    const pieces = Array.from({ length: limit }, () => '');
    for (const { segment, middle } of characters)
        pieces[Math.min(limit - 1, Math.floor(middle * limit / (width || 1)))] += segment;
    const filled = pieces.filter(Boolean);
    // Colours spread from the first character's to the last's; a single piece takes the middle one.
    const colorOf = (piece: number): number => filled.length === 1
        ? Math.floor((characters.length - 1) / 2)
        : Math.round(piece * (characters.length - 1) / (filled.length - 1));
    return filled.map((text, piece) => ({ text, style: characters[colorOf(piece)]!.style }));
}

function reduceColors(runs: readonly Run[], limit: number): Run[] {
    const stretches: Run[][] = [];
    for (const run of runs) {
        const stretch = stretches[stretches.length - 1];
        if (stretch && sameStyle({ ...stretch[0]!.style, fg: undefined }, { ...run.style, fg: undefined }))
            stretch.push(run);
        else
            stretches.push([run]);
    }
    return stretches.flatMap(stretch => reduceStretch(stretch, limit));
}

/** Codex has no dim: grey stands for it, or half the way there from the text's own colour. */
function textColor({ fg, dim }: Style): string | undefined {
    if (!dim)
        return fg;
    if (!fg)
        return DIM_GREY;
    const from = Number.parseInt((NAMED_HEX[fg] ?? fg).slice(1), 16);
    const mixed = [16, 8, 0].map(shift => Math.round((((from >> shift) & 0xff) + 0x80) / 2));
    return '#' + mixed.map(value => value.toString(16).padStart(2, '0')).join('');
}

function textNode({ text, style }: Run): UiNode {
    const color = textColor(style);
    const props = {
        preserveWhitespace: true,
        ...(color ? { color } : {}),
        ...(style.bold ? { weight: 'bold' } : {}),
        ...(style.italic ? { italic: true } : {}),
        ...(style.underline ? { underline: true } : {})
    };
    return { type: 'text', props, children: [text] };
}

/** Each stretch with one background is one text block; only a row can carry the background. */
function blocks(runs: readonly Run[]): UiNode[] {
    const groups: Run[][] = [];
    for (const run of runs) {
        const group = groups[groups.length - 1];
        if (group && group[0]!.style.bg === run.style.bg)
            group.push(run);
        else
            groups.push([run]);
    }
    return groups.map((group) => {
        const block: UiNode = { type: 'text', props: { maxLines: 1 }, children: group.map(textNode) };
        const background = group[0]!.style.bg;
        return background ? { type: 'row', props: { gap: 0, background }, children: [block] } : block;
    });
}

function column(rows: readonly Segments[]): UiNode {
    const children = rows.map((segments): UiNode => ({
        type: 'row',
        props: { gap: 0 },
        children: segments.flatMap((runs, index) => index ? [SPACER, ...blocks(runs)] : blocks(runs))
    }));
    return { type: 'col', props: { gap: 0 }, children };
}

const plainRuns = (text: string): Run[] => text ? [{ text, style: {} }] : [];

/** The longest start of `text` that fits in `bytes`, ending between two graphemes. */
function startWithin(text: string, bytes: number): string {
    let used = 0;
    let end = 0;
    for (const { segment } of segmenter.segment(text)) {
        used += Buffer.byteLength(segment);
        if (used > bytes)
            break;
        end += segment.length;
    }
    return text.slice(0, end);
}

/** A plain row in at most `bytes` of text, ending in an ellipsis if anything was left out. */
function cutRow(texts: readonly string[], bytes: number): Segments {
    const kept = texts.length > CUT_SPACERS + 1
        ? [...texts.slice(0, CUT_SPACERS), texts.slice(CUT_SPACERS).join(' ')]
        : texts;
    if (Buffer.byteLength(kept.join('')) <= bytes)
        return kept.map(plainRuns);
    let room = bytes - Buffer.byteLength(ELLIPSIS);
    const cut: string[] = [];
    for (const text of kept) {
        const start = startWithin(text, room);
        cut.push(start);
        if (start.length < text.length)
            break;
        room -= Buffer.byteLength(start);
    }
    cut[cut.length - 1] += ELLIPSIS;
    return cut.map(plainRuns);
}

/** The footer's ANSI rows as a tree Codex accepts: in colour if that fits, else plain, else cut short. */
export function toTree(lines: readonly string[]): UiNode {
    const rows = lines.map(line => splitAtMarkers(parseSgr(line)));
    for (const limit of COLOR_STEPS) {
        const colored = column(rows.map(segments => segments.map(runs => reduceColors(runs, limit))));
        if (withinLimits(colored))
            return colored;
    }
    const texts = rows.map(segments => segments.map(runs => runs.map(run => run.text).join('')));
    const plain = column(texts.map(row => row.map(plainRuns)));
    if (withinLimits(plain))
        return plain;
    const shown = texts.slice(0, CUT_ROWS);
    const share = Math.floor(LIMITS.textBytes / shown.length);
    return column(shown.map(row => cutRow(row, share)));
}
