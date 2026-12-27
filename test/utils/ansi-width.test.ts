import { describe, expect, it } from 'bun:test';
import { getVisibleText, getVisibleWidth, truncateStyledText } from '../../src/utils/ansi';

describe('getVisibleWidth', () => {
    it('counts printable ASCII one column per character', () => {
        expect(getVisibleWidth('hello world')).toBe(11);
        expect(getVisibleWidth(' ~'.repeat(200))).toBe(400);
    });

    it('keeps ASCII characters clustered with a following extender', () => {
        expect(getVisibleWidth('é')).toBe(1);
        expect(getVisibleWidth('café ok')).toBe(7);
        expect(getVisibleWidth('a‍')).toBe(1);
        expect(getVisibleWidth('#️⃣')).toBe(2);
        expect(getVisibleWidth('1⃣')).toBe(2);
        expect(getVisibleWidth('a\u{1F3FB}')).toBe(1);
    });

    it('counts a tab as one column, the space it is printed as', () => {
        expect(getVisibleWidth('a\tb')).toBe(3);
        expect(getVisibleWidth('\t\t')).toBe(2);
    });

    it('gives other ASCII control characters no width', () => {
        expect(getVisibleWidth('a\x7fb')).toBe(2);
    });

    it('measures non-ASCII text next to ASCII', () => {
        expect(getVisibleWidth(' x')).toBe(2);
        expect(getVisibleWidth('中a')).toBe(3);
        expect(getVisibleWidth(' main')).toBe(6);
        expect(getVisibleWidth('❤️')).toBe(2);
    });

    it('joins clusters split by escape sequences before measuring', () => {
        expect(getVisibleWidth('e\x1b[31ḿ')).toBe(1);
    });

    it('returns the same width when a cluster is measured repeatedly', () => {
        for (let i = 0; i < 3; i++) {
            expect(getVisibleWidth('⚠ 中 ⚠️ 🇺🇸')).toBe(10);
        }
    });
});

describe('getVisibleText', () => {
    it('drops 7-bit and C1 escape sequences between visible runs', () => {
        expect(getVisibleText('e\x1b[31ḿ')).toBe('é');
        expect(getVisibleText('x\x9b31my')).toBe('xy');
        expect(getVisibleText('ab\x9d8;;https://x.test\x9ccd\x9d8;;\x9c')).toBe('abcd');
        expect(getVisibleText('\x1b]8;;https://x.test\x07link\x1b]8;;\x07 tail\x1b')).toBe('link tail');
    });

    it('hides an escape with intermediate bytes up to its final byte (e.g. tput sgr0 ESC ( B)', () => {
        expect(getVisibleText('\x1b[32mOK\x1b(B\x1b[m done')).toBe('OK done');
        expect(getVisibleText('a\x1b$(Cb\x1b#8c')).toBe('abc');
        expect(getVisibleWidth('a\x1b(Bb')).toBe(2);
    });
});

describe('truncateStyledText edge cases', () => {
    it('never returns text wider than maxWidth when an escape splits a cluster', () => {
        const heart = '\u2764\x1b[31m\uFE0F\x1b[39m';
        const text = heart.repeat(6);
        expect(getVisibleWidth(text)).toBe(12);

        for (const ellipsis of [true, false]) {
            for (let maxWidth = 1; maxWidth < 12; maxWidth++) {
                const truncated = truncateStyledText(text, maxWidth, { ellipsis });
                expect(getVisibleWidth(truncated)).toBeLessThanOrEqual(maxWidth);
            }
        }
        expect(getVisibleText(truncateStyledText(text, 9))).toBe('\u2764\uFE0F'.repeat(3) + '...');
    });
});
