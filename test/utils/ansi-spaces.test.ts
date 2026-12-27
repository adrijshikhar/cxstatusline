import { describe, expect, it } from 'bun:test';
import { getVisibleWidth, replaceSpacesForOutput } from '../../src/utils/ansi';

describe('replaceSpacesForOutput', () => {
    it('uses a non-breaking space for ordinary spaces', () => {
        expect(replaceSpacesForOutput('a b  c')).toBe('a\u00A0b\u00A0\u00A0c');
    });

    it('uses an en space after a Private Use Area icon', () => {
        expect(replaceSpacesForOutput('\uF167 Opus')).toBe('\uF167\u2002Opus');
        expect(replaceSpacesForOutput('\u{F167A} Opus')).toBe('\u{F167A}\u2002Opus');
        expect(replaceSpacesForOutput('\u{10FFFD} x')).toBe('\u{10FFFD}\u2002x');
    });

    it('sees through color codes and link closers between the icon and the space', () => {
        expect(replaceSpacesForOutput('\x1b[36m\uF167\x1b[39m\x1b[0m x')).toBe('\x1b[36m\uF167\x1b[39m\x1b[0m\u2002x');
        expect(replaceSpacesForOutput('\uF167\x1b]8;;\x07 x')).toBe('\uF167\x1b]8;;\x07\u2002x');
        expect(replaceSpacesForOutput('\x1b[36mA\x1b[39m x')).toBe('\x1b[36mA\x1b[39m\u00A0x');
    });

    it('leaves spaces after Powerline separators alone', () => {
        expect(replaceSpacesForOutput('\uE0B0 x')).toBe('\uE0B0\u00A0x');
        expect(replaceSpacesForOutput('\uE0C0 x')).toBe('\uE0C0\u00A0x');
    });

    it('only changes the first space after the icon', () => {
        expect(replaceSpacesForOutput('\uF167  a b')).toBe('\uF167\u2002\u00A0a\u00A0b');
    });

    it('keeps the display width of the text it replaces', () => {
        const text = '\uF167 Opus \u{F167A} 4.5 | x';
        expect(getVisibleWidth(replaceSpacesForOutput(text))).toBe(getVisibleWidth(text.replace(/ /g, '\u00A0')));
    });
});
