// Guards: money formatting for the cost widgets (not connected yet).
import { describe, expect, it } from 'bun:test';
import { formatUsageCurrency } from '../../src/widgets/shared/currency';

describe('cost amounts', () => {
  it('uses the reported currency with two decimals', () => {
    expect(formatUsageCurrency(1234.567, 'USD')).toBe('$1,234.57');
    expect(formatUsageCurrency(3, 'EUR')).toBe('€3.00');
    expect(formatUsageCurrency(500, 'JPY')).toBe('¥500.00');
  });

  it('falls back to dollars for a missing or invalid currency', () => {
    expect(formatUsageCurrency(0.5, undefined)).toBe('$0.50');
    expect(formatUsageCurrency(0.5, '')).toBe('$0.50');
    expect(formatUsageCurrency(0.5, 'dollars')).toBe('$0.50');
  });
});
