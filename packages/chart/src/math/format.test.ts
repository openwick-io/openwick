import { describe, expect, it } from 'vitest';
import { formatCompact, formatCountdown, formatValue, pricePrecision } from './format';

describe('pricePrecision', () => {
  it('adapts to magnitude', () => {
    expect(pricePrecision(97000)).toBe(2);
    expect(pricePrecision(150)).toBe(2);
    expect(pricePrecision(25.5)).toBe(3);
    expect(pricePrecision(2.1)).toBe(4);
    expect(pricePrecision(0.12)).toBe(4);
    expect(pricePrecision(0.00001234)).toBe(8);
    expect(pricePrecision(0)).toBe(2);
  });
});

describe('formatCompact / formatValue', () => {
  it('compacts', () => {
    expect(formatCompact(1234)).toBe('1.23K');
    expect(formatCompact(5_600_000)).toBe('5.6M');
    expect(formatCompact(-2_500_000_000)).toBe('-2.5B');
    expect(formatCompact(12.345)).toBe('12.35');
    expect(formatCompact(123456)).toBe('123.5K');
  });
  it('formats with precision', () => {
    expect(formatValue(1234.5, 2)).toBe('1,234.50');
    expect(formatValue(NaN, 2)).toBe('—');
    expect(formatValue(2e6, 'volume')).toBe('2M');
  });
  it('countdown', () => {
    expect(formatCountdown(65_000)).toBe('01:05');
    expect(formatCountdown(3_725_000)).toBe('01:02:05');
    expect(formatCountdown(-5)).toBe('00:00');
    expect(formatCountdown(26 * 3_600_000)).toBe('1d 02h');
  });
});
