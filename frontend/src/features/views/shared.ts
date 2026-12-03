import { useCallback, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { Card } from '@/api/types';
import { matchesFilter, useBoardFilter } from '@/features/board/filters';
import { useBoardStore, useOrderedCards } from '@/features/board/store';
import { useAuthStore } from '@/stores/auth';

/**
 * Cards for the alternate views: the board's live cards, minus those the
 * header's filter excludes (the board view fades them; other views hide them).
 */
export function useVisibleCards(): Card[] {
  const cards = useOrderedCards();
  const { filter, count } = useBoardFilter();
  const labels = useBoardStore((s) => s.labels);
  const fields = useBoardStore((s) => s.fields);
  const meId = useAuthStore((s) => s.user?.id ?? null);
  return useMemo(() => (count ? cards.filter((c) => matchesFilter(c, filter, { meId, labels, fields })) : cards), [cards, filter, count, meId, labels, fields]);
}

/** Open a card's modal over the current view, keeping ?view= and filters. */
export function useOpenCard() {
  const navigate = useNavigate();
  const { search } = useLocation();
  const boardId = useBoardStore((s) => s.boardId);
  return useCallback((cardId: string, onBoard = boardId) => navigate({ pathname: `/b/${onBoard}/c/${cardId}`, search }), [navigate, search, boardId]);
}

/** Calendar dates are stored as instants; date-only edits keep the card's existing time (or 17:00). */
export function withDate(day: Date, previous: string | null | undefined, defaultHour = 17): string {
  const d = new Date(day);
  if (previous) {
    const p = new Date(previous);
    d.setHours(p.getHours(), p.getMinutes(), 0, 0);
  } else d.setHours(defaultHour, 0, 0, 0);
  return d.toISOString();
}
