/**
 * Applies board socket events to the normalised store and to the TanStack
 * caches that hold card details, comments and activity.
 *
 * Our own changes come back with our X-Client-Request-Id; those are only
 * confirmations (the REST response already updated the store), except for
 * side effects the response doesn't carry, such as rebalanced sibling keys.
 */
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { boardKeys, cardKeys } from '@/api/keys';
import type {
  Activity,
  Attachment,
  Board,
  BoardMember,
  Card,
  CardDetail,
  Checklist,
  ChecklistItem,
  Comment,
  CursorPage,
  CustomFieldDef,
  Dependency,
  Label,
  List,
  Mirror,
} from '@/api/types';
import { flash, setEditing, setGhost, useLiveStore, type PresenceEntry } from './live';
import { isOwnRequest } from './pending';
import * as store from './store';

export interface BoardEvent {
  type: string;
  seq?: number;
  payload?: Record<string, unknown>;
  actor_id?: string | null;
  client_request_id?: string | null;
  ts?: string;
}

type Rebalanced = { scope: string; id: string; positions: Record<string, string> };

export interface EventContext {
  qc: QueryClient;
  meId: string | null;
  /** The board was deleted, or we lost access. */
  onBoardGone?: () => void;
}

const patchDetail = (qc: QueryClient, cardId: string, fn: (d: CardDetail) => CardDetail) =>
  qc.setQueryData<CardDetail>(cardKeys.detail(cardId), (old) => (old ? fn(old) : old));

const upsertBy = <T extends { id: string }>(items: T[], item: T) =>
  items.some((i) => i.id === item.id) ? items.map((i) => (i.id === item.id ? item : i)) : [...items, item];

/** Prepend into page 1 of a cursor-paginated infinite query (comments, activity). */
function prependInfinite<T extends { id: string }>(qc: QueryClient, key: readonly unknown[], item: T) {
  qc.setQueryData<InfiniteData<CursorPage<T>>>(key, (old) => {
    if (!old?.pages.length) return old;
    if (old.pages.some((p) => p.results.some((r) => r.id === item.id))) {
      return { ...old, pages: old.pages.map((p) => ({ ...p, results: p.results.map((r) => (r.id === item.id ? item : r)) })) };
    }
    const [first, ...rest] = old.pages;
    return { ...old, pages: [{ ...first!, results: [item, ...first!.results] }, ...rest] };
  });
}

function removeInfinite(qc: QueryClient, key: readonly unknown[], id: string) {
  qc.setQueryData<InfiniteData<CursorPage<{ id: string }>>>(key, (old) =>
    old ? { ...old, pages: old.pages.map((p) => ({ ...p, results: p.results.filter((r) => r.id !== id) })) } : old,
  );
}

let reportTimer: ReturnType<typeof setTimeout> | undefined;
/** Dashboard tiles, timeline and calendar extras refetch at most every 2 s while events stream in. */
function refreshReports(qc: QueryClient, boardId: string) {
  clearTimeout(reportTimer);
  reportTimer = setTimeout(() => void qc.invalidateQueries({ queryKey: boardKeys.reports(boardId) }), 2000);
}

export function applyEvent(event: BoardEvent, ctx: EventContext) {
  const { qc } = ctx;
  const p = (event.payload ?? {}) as Record<string, unknown>;
  const own = isOwnRequest(event.client_request_id);
  const byOther = !!event.actor_id && event.actor_id !== ctx.meId;
  const boardId = store.useBoardStore.getState().boardId;
  const card = p.card as Card | undefined;

  if (p.rebalanced) store.applyRebalanced(p.rebalanced as Rebalanced);

  // Card details, comments and other caches are updated for every event,
  // ours included: the REST response of a part change doesn't carry the card.
  if (card) {
    patchDetail(qc, card.id, (d) => ({ ...d, ...card }));
    if (!own) {
      store.upsertCard(card);
      if (byOther) flash(card.id);
    }
  }

  const [domain] = event.type.split('.');
  if (domain && domain !== 'activity' && boardId) refreshReports(qc, boardId);

  switch (event.type) {
    // ------------------------------------------------------------- cards
    case 'card.removed':
    case 'card.deleted':
    case 'card.destroyed':
      if (!own) store.removeCard(p.card_id as string);
      break;

    // ------------------------------------------------------------- lists
    case 'list.created':
    case 'list.updated':
    case 'list.moved':
    case 'list.archived':
    case 'list.restored':
      if (!own) store.upsertList(p.list as List);
      if (event.type === 'list.restored') void qc.invalidateQueries({ queryKey: boardKeys.full(boardId ?? '') });
      break;
    case 'list.removed':
    case 'list.deleted':
    case 'list.destroyed':
      if (!own) store.removeList((p.list_id as string) ?? (p.list as List | undefined)?.id);
      break;
    case 'list.copied':
    case 'list.cards_moved':
      // Many cards at once with new positions: take a fresh snapshot.
      void qc.invalidateQueries({ queryKey: boardKeys.full(boardId ?? '') });
      break;

    // --------------------------------------------------------- card parts
    case 'checklist.created':
    case 'checklist.updated': {
      const cl = p.checklist as Checklist;
      patchDetail(qc, cl.card_id, (d) => ({ ...d, checklists: upsertBy(d.checklists, cl) }));
      break;
    }
    case 'checklist.deleted':
      if (card) patchDetail(qc, card.id, (d) => ({ ...d, checklists: d.checklists.filter((c) => c.id !== p.checklist_id) }));
      break;
    case 'checklist.item_created':
    case 'checklist.item_updated': {
      const item = p.item as ChecklistItem;
      if (card)
        patchDetail(qc, card.id, (d) => ({
          ...d,
          checklists: d.checklists.map((c) => (c.id === item.checklist_id ? { ...c, items: upsertBy(c.items, item) } : c)),
        }));
      break;
    }
    case 'checklist.item_deleted':
      if (card)
        patchDetail(qc, card.id, (d) => ({ ...d, checklists: d.checklists.map((c) => ({ ...c, items: c.items.filter((i) => i.id !== p.item_id) })) }));
      break;
    case 'attachment.created':
    case 'attachment.updated': {
      const att = p.attachment as Attachment;
      patchDetail(qc, att.card_id, (d) => ({ ...d, attachments: upsertBy(d.attachments, att) }));
      break;
    }
    case 'attachment.deleted':
      if (card) patchDetail(qc, card.id, (d) => ({ ...d, attachments: d.attachments.filter((a) => a.id !== p.attachment_id) }));
      break;
    case 'dependency.created': {
      const dep = p.dependency as Dependency;
      patchDetail(qc, dep.blocked_card_id, (d) => ({ ...d, blocked_by: upsertBy(d.blocked_by, dep) }));
      patchDetail(qc, dep.blocking_card_id, (d) => ({ ...d, blocks: upsertBy(d.blocks, dep) }));
      break;
    }
    case 'dependency.deleted':
      qc.setQueriesData<CardDetail>({ queryKey: cardKeys.all }, (d) =>
        d && 'blocked_by' in d ? { ...d, blocked_by: d.blocked_by.filter((x) => x.id !== p.dependency_id), blocks: d.blocks.filter((x) => x.id !== p.dependency_id) } : d,
      );
      break;
    case 'comment.created':
    case 'comment.updated': {
      const comment = p.comment as Comment;
      prependInfinite(qc, cardKeys.comments(comment.card_id), comment);
      break;
    }
    case 'comment.deleted':
      if (card) removeInfinite(qc, cardKeys.comments(card.id), p.comment_id as string);
      break;
    case 'time_entry.created':
    case 'time_entry.updated':
    case 'time_entry.deleted':
      if (card) void qc.invalidateQueries({ queryKey: cardKeys.timeEntries(card.id) });
      void qc.invalidateQueries({ queryKey: cardKeys.runningTimer() });
      break;

    // ------------------------------------------------- labels and fields
    case 'label.created':
    case 'label.updated':
      store.upsertLabel(p.label as Label);
      break;
    case 'label.deleted':
      store.removeLabel((p.label as { id: string }).id);
      break;
    case 'customfield.created':
      store.upsertField(p.custom_field as CustomFieldDef);
      break;
    case 'customfield.updated':
      if (p.custom_field) store.upsertField(p.custom_field as CustomFieldDef);
      if (p.values) store.setFieldValues((p.custom_field as CustomFieldDef).id, p.values as { card_id: string; value: unknown }[]);
      break;
    case 'customfield.deleted':
      store.removeField((p.custom_field as { id: string }).id);
      break;

    // ------------------------------------------------- board and members
    case 'board.updated':
    case 'board.closed':
    case 'board.reopened':
      store.setBoard(p.board as Board);
      qc.setQueryData(boardKeys.full(boardId ?? ''), (old: unknown) => (old ? { ...(old as object), board: p.board } : old));
      void qc.invalidateQueries({ queryKey: boardKeys.lists() });
      break;
    case 'board.deleted':
      ctx.onBoardGone?.();
      break;
    case 'member.added':
    case 'member.updated': {
      const member = p.member as BoardMember;
      store.upsertMember(member);
      // Our own role changed (e.g. made an observer): edit rights follow at once.
      const board = store.useBoardStore.getState().board;
      if (member.user.id === ctx.meId && board) store.setBoard({ ...board, my_role: member.role });
      break;
    }
    case 'member.removed':
      store.removeMember(p.user_id as string);
      if (p.user_id === ctx.meId) ctx.onBoardGone?.();
      break;
    case 'mirror.created':
      store.upsertMirror(p.mirror as Mirror);
      break;
    case 'mirror.deleted':
      store.removeMirror(p.mirror_id as string);
      break;
    case 'automation.changed':
    case 'automation.ran':
      void qc.invalidateQueries({ queryKey: boardKeys.rules(boardId ?? '') });
      break;
    case 'board.share_links_changed':
      void qc.invalidateQueries({ queryKey: boardKeys.shareLinks(boardId ?? '') });
      break;

    // ------------------------------------------------------------ activity
    case 'activity.created': {
      const activity = p.activity as Activity;
      prependInfinite(qc, boardKeys.activity(activity.board_id), activity);
      if (activity.card_id) prependInfinite(qc, cardKeys.activity(activity.card_id), activity);
      break;
    }

    // --------------------------------------------------------- ephemeral
    case 'presence.updated':
      useLiveStore.setState({ presence: (p.presence as PresenceEntry[]) ?? [] });
      break;
    case 'access':
      store.useBoardStore.setState({ canEdit: !!p.can_edit });
      break;
    case 'drag.started':
    case 'drag.moved':
      if (event.actor_id && event.actor_id !== ctx.meId)
        setGhost(event.actor_id, {
          cardId: p.card_id as string | undefined,
          listId: p.list_id as string | undefined,
          toListId: p.to_list_id as string | undefined,
          index: p.index as number | undefined,
        });
      break;
    case 'drag.ended':
      if (event.actor_id) setGhost(event.actor_id, null);
      break;
    case 'editing.started':
    case 'editing.ended':
      if (event.actor_id && event.actor_id !== ctx.meId) setEditing(p.card_id as string, event.actor_id, p.field as string | undefined, event.type === 'editing.started');
      break;
  }
}
