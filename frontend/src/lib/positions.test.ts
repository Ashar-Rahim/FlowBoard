import { describe, expect, it } from 'vitest';
import { between, comparePositions, isValidKey } from './positions';

describe('positions.between', () => {
  it('matches the backend for the basic cases', () => {
    expect(between(null, null)).toBe('V');
    expect(between('V', null)).toBe('W');
    expect(between(null, 'V')).toBe('U');
    expect(between('V', 'W')).toBe('VV');
    expect(between('1', null)).toBe('2');
    expect(between(null, '1')).toBe('0z');
    expect(between('zz', null)).toBe('zz1');
  });

  it('always lands strictly between, and keys stay valid', () => {
    let lo = 'V';
    const hi = 'W';
    for (let i = 0; i < 200; i++) {
      const k = between(lo, hi);
      expect(k > lo && k < hi).toBe(true);
      expect(isValidKey(k)).toBe(true);
      lo = k;
    }
    let keys = [between(null, null)];
    for (let i = 0; i < 300; i++) keys = [between(null, keys[0]), ...keys, between(keys[keys.length - 1], null)];
    const sorted = [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(sorted).toEqual(keys);
    expect(keys.every(isValidKey)).toBe(true);
  });

  it('rejects inverted or malformed bounds', () => {
    expect(() => between('W', 'V')).toThrow();
    expect(() => between('V0', null)).toThrow();
  });

  it('sorts by code unit, not locale', () => {
    const items = [
      { id: '1', position: 'a' },
      { id: '2', position: 'B' },
    ];
    expect(items.sort(comparePositions).map((i) => i.position)).toEqual(['B', 'a']);
  });
});
