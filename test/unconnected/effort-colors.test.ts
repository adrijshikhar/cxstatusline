// Guards: choosing a colour for each thinking level (editor not connected yet).
import { describe, expect, it } from 'bun:test';
import type { WidgetItem } from '../../src/types/Widget';
import {
  formatThinkingEffort,
  getBracketColorMode,
  getLevelColor,
  isLevelColorsEnabled,
  parseCustomColor,
  resetLevelColors,
  setBracketColorMode,
  setLevelColor,
  setLevelColorsEnabled,
} from '../../src/widgets/shared/effort-style';

const base: WidgetItem = { id: 'e', type: 'thinking-effort' };

describe('level colours', () => {
  it('uses the chosen colour for that level only, without changing the given widget', () => {
    const item = setLevelColor(base, 'high', 'blue');

    expect(getLevelColor(item, 'high', 'ansi256')).toBe('blue');
    expect(getLevelColor(item, 'max', 'ansi256')).toBe('red');
    expect(base.metadata).toBeUndefined();
  });

  it('draws the chosen colour', () => {
    const item = setLevelColor(setLevelColorsEnabled({ ...base, rawValue: true }, true), 'high', 'ansi256:208');

    expect(formatThinkingEffort(item, { text: 'high', level: 'high' }, { colorLevel: 'ansi256', colorsDisabled: false }))
      .toBe('\x1b[38;5;208mhigh\x1b[39m');
  });

  it('goes back to the default when one level is cleared, storing nothing', () => {
    const item = setLevelColor(setLevelColor(base, 'high', 'blue'), 'high', null);

    expect(getLevelColor(item, 'high', 'ansi256')).toBe('yellow');
    expect(item.metadata).toBeUndefined();
  });

  it('lets brackets take the widget colour, storing nothing for the default', () => {
    const widget = setBracketColorMode(base, 'widget');

    expect(getBracketColorMode(widget)).toBe('widget');
    expect(setBracketColorMode(widget, 'effort').metadata).toBeUndefined();
  });

  it('resets every level and the bracket colour, but keeps level colours switched on', () => {
    let item = setLevelColorsEnabled(base, true);
    item = setLevelColor(item, 'low', 'blue');
    item = setLevelColor(item, 'max', 'hex:ff0000');
    item = setBracketColorMode(item, 'widget');

    const reset = resetLevelColors(item);

    expect(getLevelColor(reset, 'low', 'ansi256')).toBe('brightBlack');
    expect(getLevelColor(reset, 'max', 'ansi256')).toBe('red');
    expect(getBracketColorMode(reset)).toBe('effort');
    expect(isLevelColorsEnabled(reset)).toBe(true);
  });
});

describe('typing a custom colour', () => {
  it.each([
    ['#ff8800', 'hex:ff8800'],
    ['FF8800', 'hex:FF8800'],
    ['hex:ff8800', 'hex:ff8800'],
    [' 208 ', 'ansi256:208'],
    ['0', 'ansi256:0'],
    ['ansi256:255', 'ansi256:255'],
  ])('accepts %j as %j', (input, expected) => {
    expect(parseCustomColor(input)).toBe(expected);
  });

  it.each(['', 'orange', '#ff88', '#ff88001', '256', '-1', 'hex:zzzzzz'])('rejects %j', (input) => {
    expect(parseCustomColor(input)).toBeNull();
  });
});
