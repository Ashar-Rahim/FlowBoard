import { describe, expect, it } from 'vitest';
import { contrast, readThemeTokens } from '@/test/contrast';
import { LABEL_COLORS } from '@/lib/labels';

const tokens = readThemeTokens('tokens.css');
const labels = readThemeTokens('labels.css');
const AA = 4.5;

const surfaces = ['background', 'surface', 'surface-raised', 'surface-sunken', 'subtle'];

describe.each(['light', 'dark'] as const)('%s theme', (theme) => {
  const t = tokens[theme];
  const get = (name: string) => {
    const value = t[name];
    if (!value) throw new Error(`missing token --${name}`);
    return value;
  };

  it.each(['text-primary', 'text-secondary', 'text-muted', 'brand-text'])(
    '%s passes AA on every surface',
    (text) => {
      for (const surface of surfaces) {
        expect(contrast(get(text), get(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(AA);
      }
    },
  );

  it.each(['success', 'warning', 'danger', 'info'])('%s text passes AA on its subtle bg and surface', (s) => {
    expect(contrast(get(`${s}-text`), get(`${s}-subtle`))).toBeGreaterThanOrEqual(AA);
    expect(contrast(get(`${s}-text`), get('surface'))).toBeGreaterThanOrEqual(AA);
  });

  it('white text passes AA on solid brand and danger buttons', () => {
    for (const fill of ['brand-600', 'brand-700', 'danger', 'danger-hover']) {
      expect(contrast(get('text-on-brand'), get(fill)), fill).toBeGreaterThanOrEqual(AA);
    }
  });

  it('brand-on-white passes AA on white (chips on the board header, in both themes)', () => {
    expect(contrast(get('brand-on-white'), [255, 255, 255])).toBeGreaterThanOrEqual(AA);
  });

  it('brand-900 text passes AA on brand-50 (subtle brand badge)', () => {
    expect(contrast(get('brand-900'), get('brand-50'))).toBeGreaterThanOrEqual(AA);
  });

  it.each(LABEL_COLORS)('label %s text passes AA on its bg', (name) => {
    const l = labels[theme];
    const fg = l[`label-${name}-fg`];
    const bg = l[`label-${name}-bg`];
    expect(fg && bg, `label ${name} tokens`).toBeTruthy();
    expect(contrast(fg!, bg!)).toBeGreaterThanOrEqual(AA);
  });
});
