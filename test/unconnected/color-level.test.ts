// Guards: choosing the colour level in the editor (not connected yet).
import { describe, expect, it } from 'bun:test';
import type { WidgetItem } from '../../src/types/Widget';
import { hasCustomWidgetColors, sanitizeLinesForColorLevel } from '../../src/utils/color-sanitize';
import { getColorDisplayName } from '../../src/utils/colors';

const lines: WidgetItem[][] = [
  [{ id: '1', type: 'model', color: 'hex:FF00AA', backgroundColor: 'hex:112233' }],
  [{ id: '2', type: 'model', color: 'ansi256:111', backgroundColor: 'ansi256:24' }],
  [{ id: '3', type: 'model', color: 'red', backgroundColor: 'bgBlue' }],
];

function colorsAt(level: 0 | 1 | 2 | 3) {
  return sanitizeLinesForColorLevel(lines, level).map((line) => [line[0]?.color, line[0]?.backgroundColor]);
}

describe('changing the colour level', () => {
  it('knows when there are custom colours to lose', () => {
    expect(hasCustomWidgetColors([[{ id: '1', type: 'model', color: 'ansi256:120' }]])).toBe(true);
    expect(hasCustomWidgetColors([[], [{ id: '2', type: 'model', backgroundColor: 'hex:AA00BB' }]])).toBe(true);
    expect(hasCustomWidgetColors([[{ id: '3', type: 'model', color: 'cyan', backgroundColor: 'bgRed' }]])).toBe(false);
  });

  it('resets only the colours the new level cannot show', () => {
    expect(colorsAt(2)).toEqual([['cyan', undefined], ['ansi256:111', 'ansi256:24'], ['red', 'bgBlue']]);
    expect(colorsAt(3)).toEqual([['hex:FF00AA', 'hex:112233'], ['cyan', undefined], ['red', 'bgBlue']]);
    expect(colorsAt(1)).toEqual([['cyan', undefined], ['cyan', undefined], ['red', 'bgBlue']]);
    expect(colorsAt(0)).toEqual([['cyan', undefined], ['cyan', undefined], ['red', 'bgBlue']]);
  });

  it('leaves the lines it was given as they were', () => {
    sanitizeLinesForColorLevel(lines, 0);
    expect(lines[0]?.[0]?.color).toBe('hex:FF00AA');
    expect(lines[0]?.[0]?.backgroundColor).toBe('hex:112233');
  });

  it('names colours for people, and shows a custom colour as typed', () => {
    expect(getColorDisplayName('brightBlack')).toBe('Bright Black');
    expect(getColorDisplayName('hex:FF00AA')).toBe('hex:FF00AA');
  });
});
