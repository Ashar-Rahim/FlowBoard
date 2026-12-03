import { describe, expect, it } from 'vitest';
import { passwordStrength } from './password-strength';

describe('passwordStrength', () => {
  it.each([
    ['', 0],
    ['short1!', 0],
    ['12345678', 0],
    ['password123', 1],
    ['sunflower', 1],
    ['Sunflower7', 3],
    ['correct-Horse-battery-42', 4],
  ])('%s → %i', (pw, score) => {
    expect(passwordStrength(pw).score).toBe(score);
  });

  it('marks passwords containing the user’s name or email as weak', () => {
    expect(passwordStrength('AdaLovelace-2024!', ['ada.lovelace@example.com', 'Ada Lovelace']).score).toBeLessThanOrEqual(1);
    expect(passwordStrength('lovelace-2024-Rocks!', ['someone@example.com', 'Ada Lovelace']).score).toBeLessThanOrEqual(1);
    expect(passwordStrength('lovelace-2024-Rocks!', ['someone@example.com', 'Grace Hopper']).score).toBeGreaterThan(1);
  });

  it('gives a tip for weak passwords', () => {
    expect(passwordStrength('abc').tip).toBe('Use at least 8 characters.');
    expect(passwordStrength('aaaaaaaaaaaa').tip).toMatch(/repeated/);
  });
});
