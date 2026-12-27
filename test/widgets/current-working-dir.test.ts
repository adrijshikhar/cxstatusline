import { describe, expect, it, spyOn } from 'bun:test';
import * as os from 'node:os';
import { CurrentWorkingDirWidget } from '../../src/widgets/CurrentWorkingDir';
import { DEFAULT_SETTINGS } from '../../src/types/Settings';
import type { RenderContext } from '../../src/types/RenderContext';
import type { WidgetItem } from '../../src/types/Widget';
import { renderStatusLines } from '../../src/utils/renderer';

const widget = new CurrentWorkingDirWidget();

function createItem(metadata: Record<string, string> = {}, rawValue = true): WidgetItem {
    return {
        id: 'cwd',
        type: 'current-working-dir',
        rawValue,
        metadata
    };
}

function createContext(cwd?: string, isPreview = false): RenderContext {
    return {
        isPreview,
        terminalWidth: 200,
        now: new Date(),
        data: {
            payload_version: 1,
            session: cwd ? { cwd } : undefined
        }
    };
}

describe('CurrentWorkingDirWidget', () => {
    const home = os.homedir();

    describe('fishStyle', () => {
        it.each([
            { path: '/srv/👨‍👩‍👧 family/.sub/last', expected: '/srv/👨‍👩‍👧/.s/last' },
            { path: '\\\\server\\share\\team\\repo', expected: '\\\\server\\s\\t\\repo' },
            { path: '//server/share/team/repo', expected: '//server/s/t/repo' },
            { path: 'C:\\Users\\me\\proj\\sub', expected: 'C:\\U\\m\\p\\sub' }
        ])('should abbreviate $path to whole characters, and keep its root', ({ path, expected }) => {
            const item = createItem({ fishStyle: 'true' }, true);
            const result = widget.render(
                item,
                createContext(path),
                DEFAULT_SETTINGS
            );
            expect(result).toBe(expected);
        });

        it('should disable fishStyle and drop a segment count saved next to it', () => {
            const item = createItem({ fishStyle: 'true', segments: '2' });
            const result = widget.handleEditorAction('toggle-fish-style', item);
            expect(result?.metadata?.fishStyle).toBeUndefined();
            expect(result?.metadata?.segments).toBeUndefined();
        });

        it('should replace home directory with ~ and abbreviate middle segments', () => {
            const item = createItem({ fishStyle: 'true' }, true);
            const result = widget.render(
                item,
                createContext(`${home}/Documents/Projects/app`),
                DEFAULT_SETTINGS
            );
            expect(result).toBe('~/D/P/app');
        });

        it('should not abbreviate non-home sibling paths with shared prefix', () => {
            const spy = spyOn(os, 'homedir').mockReturnValue('/Users/al');
            try {
                const item = createItem({ fishStyle: 'true' }, true);
                const result = widget.render(
                    item,
                    createContext('/Users/alex/project'),
                    DEFAULT_SETTINGS
                );
                expect(result).toBe('/Users/a/project');
            } finally {
                spy.mockRestore();
            }
        });
    });

    describe('segments with home abbreviation', () => {
        it('should not count ~ as a segment', () => {
            const item = createItem({ abbreviateHome: 'true', segments: '2' }, true);
            const result = widget.render(
                item,
                createContext(`${home}/Projects/my-project`),
                DEFAULT_SETTINGS
            );
            expect(result).toBe('~/Projects/my-project');
        });

        it('should preview segments on sample path after ~', () => {
            const item = createItem({ abbreviateHome: 'true', segments: '2' }, true);
            expect(widget.render(item, createContext(undefined, true), DEFAULT_SETTINGS)).toBe('~/.../Projects/my-project');
        });
    });

    describe('links', () => {
        const link = (url: string, text: string) => `\x1b]8;;${url}\x1b\\${text}\x1b]8;;\x1b\\`;

        it.each([
            ['file', 'file:///'], ['vscode', 'vscode://file/'], ['cursor', 'cursor://file/'], ['zed', 'zed://file/']
        ])('%s mode links the shortened label to the full path', (linkTo, start) => {
            const spy = spyOn(os, 'homedir').mockReturnValue('/Users/ex ample');
            try {
                const item = createItem({ abbreviateHome: 'true', segments: '1', linkTo }, true);
                expect(widget.render(item, createContext('/Users/ex ample/a/b#'), DEFAULT_SETTINGS))
                    .toBe(link(`${start}Users/ex%20ample/a/b%23`, '~/.../b#'));
            } finally {
                spy.mockRestore();
            }
        });

        it('keeps the text without a link when the path has none, and shows nothing without a path', () => {
            for (const [linkTo, path] of ['file', 'vscode'].flatMap(mode => ['\\\\server#fragment\\share', '/tmp/\uD800', 'relative/project'].map(path => [mode, path] as const))) {
                expect(widget.render(createItem({ linkTo }, true), createContext(path), DEFAULT_SETTINGS)).toBe(path);
            }
            expect(widget.render(createItem({ linkTo: 'browser' }, false), createContext('/srv'), DEFAULT_SETTINGS)).toBe('cwd: /srv');
            expect(widget.render(createItem({ linkTo: 'file' }), createContext(), DEFAULT_SETTINGS)).toBeNull();
        });

        it('previews the shortened label and complete file target', () => {
            const item = createItem({ abbreviateHome: 'true', segments: '2', linkTo: 'file' }, false);
            expect(widget.render(item, createContext(undefined, true), DEFAULT_SETTINGS))
                .toBe(link('file:///Users/example/Documents/Projects/my-project', 'cwd: ~/.../Projects/my-project'));
        });

        it('reaches the status line whole', () => {
            const settings = { ...DEFAULT_SETTINGS, lines: [[createItem({ linkTo: 'file' }, true)]] };
            expect(renderStatusLines(settings, createContext('/Users/example/project'))[0]).toContain(link('file:///Users/example/project', '/Users/example/project'));
        });

        it('l cycles through the modes and back to none, keeping the other settings', () => {
            let item = createItem({ abbreviateHome: 'true', segments: '2' });
            const action = widget.getCustomKeybinds().find(({ key }) => key === 'l')?.action ?? '';
            const seen = Array.from({ length: 5 }, () => {
                item = widget.handleEditorAction(action, item)!;
                return widget.getEditorDisplay(item).modifierText;
            });
            expect(seen).toEqual(['file', 'VS Code', 'Cursor', 'Zed'].map(mode => `(~, segments: 2, link: ${mode})`).concat('(~, segments: 2)'));
        });
    });
});
