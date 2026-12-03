import { QueryClient } from '@tanstack/react-query';
import { waitFor } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { BoardFull, Card } from '@/api/types';
import { toast } from '@/components/ui/sonner';
import { db } from '@/mocks/db';
import { server } from '@/mocks/server';
import { signIn } from '@/test/render';
import { applyEvent } from './events';
import { useLiveStore, resetLive } from './live';
import { isOwnRequest, moveCard, resetPending } from './pending';
import { hydrate, orderedCards, resetBoard, useBoardStore } from './store';

const sprint = () => db.boards.find((b) => b.title === 'Sprint 24')!;
const ids = (listId: string) => useBoardStore.getState().cardOrder[listId] ?? [];
/** Server-side order of a list, by position (byte-wise, like the backend). */
const serverOrder = (listId: string) =>
  db.cards
    .filter((c) => c.list_id === listId && !c.archived_at)
    .sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0))
    .map((c) => c.id);

async function load() {
  await signIn();
  hydrate(await api.get<BoardFull>(`/boards/${sprint().id}/full/`));
}

beforeEach(async () => {
  resetPending();
  resetBoard();
  resetLive();
  await load();
});
afterEach(() => resetPending());

describe('board store', () => {
  it('hydrates lists in position order with each list’s cards', () => {
    const s = useBoardStore.getState();
    expect(s.listOrder.map((id) => s.lists[id]!.title)).toEqual(['Backlog', 'To do', 'Doing', 'Review', 'Done']);
    expect(orderedCards(s).length).toBe(db.cards.filter((c) => c.board_id === sprint().id).length);
    expect(s.fields['cf-points']?.name).toBe('Story points');
  });

  it('ignores a stale copy of a card', () => {
    const card = Object.values(useBoardStore.getState().cards)[0]!;
    applyEvent({ type: 'card.updated', seq: 1, payload: { card: { ...card, title: 'Old', version: card.version - 1 } } }, { qc: new QueryClient(), meId: 'u-demo' });
    expect(useBoardStore.getState().cards[card.id]!.title).toBe(card.title);
  });
});

describe('optimistic moves', () => {
  it('moves at once and lands exactly where dropped after a burst of slow requests', async () => {
    // A slow network: every move takes 40ms.
    server.use(
      // Returning nothing falls through to the regular mock handler.
      http.post('*/api/v1/cards/:id/move/', async () => {
        await delay(40);
      }),
    );
    const [backlog, todo] = useBoardStore.getState().listOrder as [string, string];
    const cards = [...ids(backlog)];
    expect(cards.length).toBeGreaterThanOrEqual(2);
    // Ping-pong every Backlog card into To do and back, quickly.
    for (let round = 0; round < 3; round++) {
      for (const id of cards) moveCard(id, todo, 0);
      for (const id of cards) moveCard(id, backlog, ids(backlog).length);
    }
    for (const id of cards) moveCard(id, todo, ids(todo).length);
    const expected = ids(todo);
    // The UI never waits on the network…
    expect(expected.slice(-cards.length)).toEqual(cards);
    // …and the server ends up agreeing with it, with no jump back in between.
    await waitFor(() => expect(serverOrder(todo)).toEqual(expected), { timeout: 5000 });
    expect(ids(todo)).toEqual(expected);
  });

  it('rolls back, takes the server’s copy and explains on a version conflict', async () => {
    const info = vi.spyOn(toast, 'info');
    const [, todo, doing] = useBoardStore.getState().listOrder as [string, string, string];
    const id = ids(todo)[0]!;
    // Someone else moved it first.
    const remote = db.cards.find((c) => c.id === id)!;
    Object.assign(remote, { list_id: doing, version: remote.version + 1 });
    moveCard(id, useBoardStore.getState().listOrder[0]!, 0);
    await waitFor(() => expect(useBoardStore.getState().cards[id]!.list_id).toBe(doing));
    expect(ids(doing)).toContain(id);
    expect(info).toHaveBeenCalledWith('Someone else moved this card — updated to latest');
    info.mockRestore();
  });

  it('warns but still moves into a list at its WIP limit', () => {
    const [backlog, todo] = useBoardStore.getState().listOrder as [string, string];
    useBoardStore.setState((s) => ({ lists: { ...s.lists, [todo]: { ...s.lists[todo]!, wip_limit: 1 } } }));
    const result = moveCard(ids(backlog)[0]!, todo, 0);
    expect(result.wipExceeded?.list.id).toBe(todo);
    expect(ids(todo).length).toBeGreaterThan(1);
  });
});

describe('socket events', () => {
  const ctx = () => ({ qc: new QueryClient(), meId: 'u-demo' });

  it('applies other people’s changes and flashes the card', () => {
    const card = Object.values(useBoardStore.getState().cards)[0]!;
    applyEvent({ type: 'card.updated', seq: 2, actor_id: 'u-alice', payload: { card: { ...card, title: 'Renamed by Alice', version: card.version + 1 } } }, ctx());
    expect(useBoardStore.getState().cards[card.id]!.title).toBe('Renamed by Alice');
    expect(useLiveStore.getState().flashes[card.id]).toBeTruthy();
  });

  it('skips the echo of our own request', async () => {
    const [backlog, todo] = useBoardStore.getState().listOrder as [string, string];
    const id = ids(backlog)[0]!;
    let requestId = '';
    server.use(
      http.post('*/api/v1/cards/:id/move/', async ({ request }) => {
        requestId = request.headers.get('x-client-request-id')!;
        await delay(400); // still in flight while the echo arrives
        return HttpResponse.json({ error: { code: 'x', message: 'x', fields: {} } }, { status: 503 });
      }),
    );
    moveCard(id, todo, 0);
    await waitFor(() => expect(requestId).not.toBe(''));
    expect(isOwnRequest(requestId)).toBe(true);
    // An echo carrying an older placement must not undo the optimistic move.
    const stale = { ...(useBoardStore.getState().cards[id] as Card), list_id: backlog, version: 999 };
    applyEvent({ type: 'card.moved', seq: 3, client_request_id: requestId, actor_id: 'u-demo', payload: { card: stale } }, ctx());
    expect(useBoardStore.getState().cards[id]!.list_id).toBe(todo);
  });

  it('removes a card deleted elsewhere', () => {
    const id = Object.keys(useBoardStore.getState().cards)[0]!;
    applyEvent({ type: 'card.deleted', seq: 4, actor_id: 'u-alice', payload: { card_id: id } }, ctx());
    expect(useBoardStore.getState().cards[id]).toBeUndefined();
  });
});
