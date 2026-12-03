import { hashString } from './utils';

export const LABEL_COLORS = [
  'green', 'yellow', 'orange', 'red', 'purple', 'blue', 'sky', 'lime', 'pink', 'black',
] as const;

export type LabelColor = (typeof LABEL_COLORS)[number];

export const LABEL_COLOR_NAMES: Record<LabelColor, string> = {
  green: 'Green', yellow: 'Yellow', orange: 'Orange', red: 'Red', purple: 'Purple',
  blue: 'Blue', sky: 'Sky', lime: 'Lime', pink: 'Pink', black: 'Black',
};

/**
 * Static class strings (Tailwind can only see literal class names).
 * subtle = tinted chip, solid = swatch / card cover strip.
 */
export const labelClasses: Record<LabelColor, { subtle: string; solid: string; ring: string }> = {
  green: { subtle: 'bg-label-green-bg text-label-green-fg', solid: 'bg-label-green', ring: 'ring-label-green' },
  yellow: { subtle: 'bg-label-yellow-bg text-label-yellow-fg', solid: 'bg-label-yellow', ring: 'ring-label-yellow' },
  orange: { subtle: 'bg-label-orange-bg text-label-orange-fg', solid: 'bg-label-orange', ring: 'ring-label-orange' },
  red: { subtle: 'bg-label-red-bg text-label-red-fg', solid: 'bg-label-red', ring: 'ring-label-red' },
  purple: { subtle: 'bg-label-purple-bg text-label-purple-fg', solid: 'bg-label-purple', ring: 'ring-label-purple' },
  blue: { subtle: 'bg-label-blue-bg text-label-blue-fg', solid: 'bg-label-blue', ring: 'ring-label-blue' },
  sky: { subtle: 'bg-label-sky-bg text-label-sky-fg', solid: 'bg-label-sky', ring: 'ring-label-sky' },
  lime: { subtle: 'bg-label-lime-bg text-label-lime-fg', solid: 'bg-label-lime', ring: 'ring-label-lime' },
  pink: { subtle: 'bg-label-pink-bg text-label-pink-fg', solid: 'bg-label-pink', ring: 'ring-label-pink' },
  black: { subtle: 'bg-label-black-bg text-label-black-fg', solid: 'bg-label-black', ring: 'ring-label-black' },
};

export function isLabelColor(value: string): value is LabelColor {
  return (LABEL_COLORS as readonly string[]).includes(value);
}

/** Deterministic colour for things without one (avatar fallbacks). Skips black. */
export function colorForKey(key: string): LabelColor {
  const palette = LABEL_COLORS.filter((c) => c !== 'black');
  return palette[hashString(key) % palette.length]!;
}
