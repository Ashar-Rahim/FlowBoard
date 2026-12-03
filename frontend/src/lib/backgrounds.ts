import type { CSSProperties } from 'react';
import type { Board, BoardGradientKey } from '@/api/types';

/**
 * Board backgrounds are user content, not UI chrome, so they are the one place
 * raw colours are allowed. Keys match the backend's BoardGradient choices.
 * `base` is sent as background_color so places that only know a colour
 * (reports, emails) still show something close.
 */
export const GRADIENTS: Record<BoardGradientKey, { name: string; css: string; base: string }> = {
  aurora: { name: 'Aurora', css: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 50%, #db2777 100%)', base: '#5b21b6' },
  sunset: { name: 'Sunset', css: 'linear-gradient(135deg, #f97316 0%, #e11d48 100%)', base: '#ea580c' },
  ocean: { name: 'Ocean', css: 'linear-gradient(135deg, #0ea5e9 0%, #2563eb 100%)', base: '#0284c7' },
  forest: { name: 'Forest', css: 'linear-gradient(135deg, #16a34a 0%, #065f46 100%)', base: '#15803d' },
  lagoon: { name: 'Lagoon', css: 'linear-gradient(135deg, #14b8a6 0%, #0e7490 100%)', base: '#0f766e' },
  dusk: { name: 'Dusk', css: 'linear-gradient(135deg, #1e3a8a 0%, #6d28d9 60%, #be185d 100%)', base: '#3730a3' },
  peach: { name: 'Peach', css: 'linear-gradient(135deg, #fb923c 0%, #f472b6 100%)', base: '#f97316' },
  berry: { name: 'Berry', css: 'linear-gradient(135deg, #9d174d 0%, #7e22ce 100%)', base: '#9d174d' },
  mint: { name: 'Mint', css: 'linear-gradient(135deg, #34d399 0%, #0891b2 100%)', base: '#059669' },
  ember: { name: 'Ember', css: 'linear-gradient(135deg, #b91c1c 0%, #f59e0b 100%)', base: '#b91c1c' },
  sky: { name: 'Sky', css: 'linear-gradient(135deg, #38bdf8 0%, #818cf8 100%)', base: '#0ea5e9' },
  slate: { name: 'Slate', css: 'linear-gradient(135deg, #334155 0%, #0f172a 100%)', base: '#334155' },
};

export const GRADIENT_KEYS = Object.keys(GRADIENTS) as BoardGradientKey[];

export const SOLID_COLORS = [
  { name: 'Blue', value: '#0079bf' },
  { name: 'Orange', value: '#d29034' },
  { name: 'Green', value: '#519839' },
  { name: 'Red', value: '#b04632' },
  { name: 'Purple', value: '#89609e' },
  { name: 'Pink', value: '#cd5a91' },
  { name: 'Teal', value: '#00838f' },
  { name: 'Gray', value: '#5e6c84' },
] as const;

export type BackgroundChoice =
  | { kind: 'gradient'; key: BoardGradientKey }
  | { kind: 'color'; value: string }
  | { kind: 'image'; file: File; previewUrl: string };

export const DEFAULT_BACKGROUND: BackgroundChoice = { kind: 'gradient', key: 'aurora' };

type BoardBackground = Pick<Board, 'background_color' | 'background_gradient' | 'background_image_url'>;

function isGradient(key: string | null | undefined): key is BoardGradientKey {
  return !!key && key in GRADIENTS;
}

/** Inline style for anything showing a board's background. Image > gradient > colour. */
export function boardBackgroundStyle(board: Partial<BoardBackground>): CSSProperties {
  if (board.background_image_url) {
    return {
      backgroundColor: board.background_color || '#0079bf',
      backgroundImage: `url("${board.background_image_url.replace(/"/g, '%22')}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
    };
  }
  if (isGradient(board.background_gradient)) return { backgroundImage: GRADIENTS[board.background_gradient].css };
  return { backgroundColor: board.background_color || '#0079bf' };
}

export function choiceStyle(choice: BackgroundChoice): CSSProperties {
  if (choice.kind === 'gradient') return { backgroundImage: GRADIENTS[choice.key].css };
  if (choice.kind === 'color') return { backgroundColor: choice.value };
  return { backgroundImage: `url("${choice.previewUrl}")`, backgroundSize: 'cover', backgroundPosition: 'center' };
}

/** The API fields for a choice (an image is uploaded separately after creation). */
export function choiceFields(choice: BackgroundChoice): { background_color: string; background_gradient: BoardGradientKey | '' } {
  if (choice.kind === 'gradient') return { background_color: GRADIENTS[choice.key].base, background_gradient: choice.key };
  if (choice.kind === 'color') return { background_color: choice.value, background_gradient: '' };
  return { background_color: '#5e6c84', background_gradient: '' };
}
