import { readFileSync } from 'node:fs';
import path from 'node:path';

export type Rgb = [number, number, number];
export type ThemeTokens = Record<string, Rgb>;

const stylesDir = path.resolve(__dirname, '../styles');

/** Parse `--name: r g b;` declarations out of the light and dark blocks of a CSS file. */
export function readThemeTokens(file: string): { light: ThemeTokens; dark: ThemeTokens } {
  const css = readFileSync(path.join(stylesDir, file), 'utf8');
  const block = (selector: RegExp) => {
    const match = css.match(selector);
    if (!match?.[1]) throw new Error(`Block ${selector} not found in ${file}`);
    const tokens: ThemeTokens = {};
    for (const m of match[1].matchAll(/--([\w-]+):\s*(\d+)\s+(\d+)\s+(\d+)\s*;/g)) {
      tokens[m[1]!] = [Number(m[2]), Number(m[3]), Number(m[4])];
    }
    return tokens;
  };
  return {
    light: block(/:root,\s*\.light\s*\{([^}]*)\}/),
    dark: block(/\n\.dark\s*\{([^}]*)\}/),
  };
}

function luminance([r, g, b]: Rgb): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
