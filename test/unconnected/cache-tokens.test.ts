// Guards: the cache read and cache write widgets (not connected yet).
import { describe, expect, it } from 'bun:test';
import { getContextWindowTurnCacheTokens } from '../../src/utils/context-window';
import {
  formatTokensWithPercentage,
  getCacheReadPercentage,
  getCacheTokens,
  getCacheWritePercentage,
} from '../../src/widgets/shared/cache-metrics';

// Codex counts cached tokens inside input_tokens.
const usage = { input_tokens: 10000, cached_input_tokens: 8000 };
const tokens = { read: 8000, creation: 0, input: 10000 };

describe('cache read and write', () => {
  it('reads the counts from the Codex payload', () => {
    expect(getCacheTokens({ data: { usage } } as any, false)).toEqual(tokens);
    expect(getContextWindowTurnCacheTokens({ usage })).toEqual(tokens);
  });

  it('also reads a context_window.current_usage payload', () => {
    const data = {
      context_window: {
        current_usage: { input_tokens: 500, cache_creation_input_tokens: 2000, cache_read_input_tokens: 8000 },
      },
    };

    expect(getContextWindowTurnCacheTokens(data)).toEqual({ read: 8000, creation: 2000, input: 500 });
  });

  it('has nothing to show without counts', () => {
    expect(getCacheTokens({ data: {} } as any, false)).toBeNull();
    expect(getContextWindowTurnCacheTokens({})).toBeNull();
    expect(getContextWindowTurnCacheTokens(undefined)).toBeNull();
  });

  it('splits the input into the part read from cache and the rest', () => {
    expect(getCacheReadPercentage(tokens)).toBe(80);
    expect(getCacheWritePercentage(tokens)).toBe(20);
  });

  it('shows the count with its share, and drops the share when there is no input', () => {
    const empty = { read: 0, creation: 0, input: 0 };

    expect(formatTokensWithPercentage(8000, 80)).toBe('8.0k (80.0%)');
    expect(getCacheReadPercentage(empty)).toBeNull();
    expect(getCacheWritePercentage(empty)).toBeNull();
    expect(formatTokensWithPercentage(0, null)).toBe('0');
  });
});
