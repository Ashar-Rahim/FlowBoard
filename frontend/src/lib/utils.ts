import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// Teach tailwind-merge our custom tokens so `cn('text-sm', 'text-primary')`
// keeps both (size vs colour) and custom shadows/z-indexes dedupe correctly.
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [{ text: ['2xs', 'xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl'] }],
      'text-color': [{ text: ['primary', 'secondary', 'muted', 'on-brand'] }],
      z: [{ z: ['raised', 'sticky', 'header', 'overlay', 'modal', 'popover', 'toast', 'tooltip'] }],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Up to two initials from a display name or email. */
export function initials(name: string): string {
  const base = name.includes('@') ? name.split('@')[0]! : name;
  const parts = base.split(/[\s._-]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0]![0]! + parts[parts.length - 1]![0]! : base.slice(0, 2);
  return letters.toUpperCase();
}

/** Stable small integer hash, for deterministic per-user colours. */
export function hashString(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i++) h = (h * 31 + value.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** URL-friendly slug from a title ("Q3 Launch!" → "q3-launch"). */
export function slugify(value: string, fallback = 'board'): string {
  return (
    value
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || fallback
  );
}

/** Path to a board, with a readable slug. */
export function boardPath(board: { id: string; title: string }): string {
  return `/b/${board.id}/${slugify(board.title)}`;
}

/** True on Apple platforms, where shortcuts use ⌘ instead of Ctrl. */
export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

/** The modifier key label for shortcuts on this platform. */
export const modKey = isMac ? '⌘' : 'Ctrl';

/** True when a keyboard event comes from somewhere the user is typing. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
}
