import { useEffect, useState } from 'react';
import { isLabelColor } from '@/lib/labels';

/** Chart colours from the design tokens. */

const VIZ_VARS = ['viz-1', 'viz-2', 'viz-3', 'viz-4', 'viz-5', 'viz-6', 'viz-7', 'viz-8', 'viz-good', 'viz-warning', 'viz-serious', 'viz-critical', 'viz-neutral', 'viz-grid', 'text-secondary', 'text-muted', 'surface'] as const;
export type Viz = Record<(typeof VIZ_VARS)[number], string> & { series: string[]; label: (c: string) => string };

/** Resolve the chart tokens to colours (SVG attributes can't take var()); re-read on theme change. */
export function useViz(): Viz {
  const read = () => {
    const css = getComputedStyle(document.documentElement);
    const get = (v: string) => `rgb(${css.getPropertyValue(`--${v}`).trim().split(/\s+/).join(',')})`;
    const out = Object.fromEntries(VIZ_VARS.map((v) => [v, get(v)])) as unknown as Viz;
    out.series = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => out[`viz-${n}` as 'viz-1']);
    out.label = (c: string) => get(`label-${isLabelColor(c) ? c : 'black'}-solid`);
    return out;
  };
  const [viz, setViz] = useState(read);
  useEffect(() => {
    const obs = new MutationObserver(() => setViz(read()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    return () => obs.disconnect();
  }, []);
  return viz;
}
