// Guards: the status line warning for a broken settings file (not connected yet).
import { describe, expect, it } from 'bun:test';
import { buildConfigWarningBadge } from '../../src/utils/renderer';

describe('broken settings warning', () => {
  it('is plain text where the terminal has no colour', () => {
    expect(buildConfigWarningBadge(0)).toBe('⚠ invalid config');
  });

  it('is red where the terminal has colour', () => {
    expect(buildConfigWarningBadge(1)).toBe('\x1b[31m⚠ invalid config\x1b[39m');
    expect(buildConfigWarningBadge(2)).toBe('\x1b[38;5;160m⚠ invalid config\x1b[39m');
  });
});
