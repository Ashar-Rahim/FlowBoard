/**
 * In-memory data for MSW: enough of a workspace to use every screen without a
 * backend. `resetDb()` restores the seed (tests call it between cases).
 *
 * Sign in as demo@flowboard.local / flowboard123, or 2fa@flowboard.local /
 * flowboard123 with code 123456.
 */
import { resetAutomation } from './automation-handlers';
import { resetBoardAdmin } from './board-admin-handlers';
import { resetAccount } from './account-handlers';
import { resetAdmin } from './admin-handlers';
import type { Activity, Attachment, Board, BoardGradientKey, Card, Checklist, Collection, Comment, CustomFieldDef, Dependency, Invitation, Label, List, Membership, Mirror, Notification, TimeEntry, User, Workspace } from '@/api/types';

import { between } from '@/lib/positions';

export const MOCK_PASSWORD = 'flowboard123';
export const MOCK_TOTP = '123456';

const iso = (offsetHours = 0) => new Date(Date.now() + offsetHours * 3600_000).toISOString();
let seq = 0;
/** Deterministic ids: the seed gets the same ids on every page load, so deep links and reloads work. */
export const uid = (prefix: string) => `${prefix}-${(++seq).toString(16).padStart(4, '0')}-4000-8000-000000000000`;

function makeUser(id: string, email: string, full_name: string, extra: Partial<User> = {}): User {
  return {
    id,
    email,
    full_name,
    username: email.split('@')[0]!.replace(/\W/g, '_'),
    avatar_url: null,
    timezone: 'UTC',
    is_email_verified: true,
    has_2fa: false,
    has_password: true,
    preferences: {},
    date_joined: iso(-24 * 90),
    ...extra,
  };
}

function makeBoard(workspace_id: string, title: string, opts: Partial<Board> & { gradient?: BoardGradientKey } = {}): Board {
  const { gradient, ...rest } = opts;
  return {
    id: uid('b0ard'),
    workspace_id,
    title,
    description: '',
    background_color: '#0079bf',
    background_gradient: gradient ?? '',
    background_image_url: null,
    visibility: 'workspace',
    comment_permission: 'members',
    invite_permission: 'admins',
    card_covers: true,
    card_aging: 'none',
    is_template: false,
    closed_at: null,
    collection_id: null,
    created_by_id: 'u-demo',
    version: 1,
    my_role: 'admin',
    is_starred: false,
    created_at: iso(-24 * 30),
    updated_at: iso(-Math.random() * 24 * 7),
    ...rest,
  } as Board;
}

export interface Db {
  users: (User & { password: string })[];
  workspaces: Workspace[];
  memberships: (Membership & { workspace_id: string })[];
  collections: Collection[];
  boards: Board[];
  lists: List[];
  cards: Card[];
  labels: Label[];
  notifications: (Notification & { recipient_id: string })[];
  invitations: Invitation[];
  customFields: CustomFieldDef[];
  checklists: Checklist[];
  comments: Comment[];
  attachments: Attachment[];
  dependencies: Dependency[];
  activity: Activity[];
  timeEntries: TimeEntry[];
  mirrors: Omit<Mirror, 'card'>[];
  watching: Set<string>;
}

function seed(): Db {
  seq = 0;
  const demo = makeUser('u-demo', 'demo@flowboard.local', 'Demo User');
  const alice = makeUser('u-alice', 'alice@flowboard.local', 'Alice Chen');
  const bob = makeUser('u-bob', 'bob@flowboard.local', 'Bob Okafor');
  const twofa = makeUser('u-2fa', '2fa@flowboard.local', 'Tara Fields', { has_2fa: true });

  const acme: Workspace = {
    id: 'w-acme',
    name: 'Acme Product',
    slug: 'acme-product',
    description: 'Roadmap, sprints and launches for the Acme app.',
    logo_url: null,
    owner_id: demo.id,
    my_role: 'admin',
    created_at: iso(-24 * 90),
    updated_at: iso(-24),
  };
  const personal: Workspace = { ...acme, id: 'w-personal', name: 'Personal', slug: 'personal', description: '', my_role: 'admin' };

  const collections: Collection[] = [
    { id: 'c-eng', workspace_id: acme.id, name: 'Engineering', created_at: iso(-24 * 60) },
    { id: 'c-mkt', workspace_id: acme.id, name: 'Marketing', created_at: iso(-24 * 60) },
  ];

  const sprint = makeBoard(acme.id, 'Sprint 24', { gradient: 'aurora', background_color: '#5b21b6', is_starred: true, collection_id: 'c-eng' });
  const boards: Board[] = [
    sprint,
    makeBoard(acme.id, 'Product roadmap', { gradient: 'ocean', background_color: '#0284c7', is_starred: true }),
    makeBoard(acme.id, 'Bug triage', { background_color: '#b04632', collection_id: 'c-eng' }),
    makeBoard(acme.id, 'Launch: v2.0', { gradient: 'sunset', background_color: '#ea580c', collection_id: 'c-mkt' }),
    makeBoard(acme.id, 'Content calendar', { background_color: '#519839', collection_id: 'c-mkt', visibility: 'private' }),
    makeBoard(acme.id, 'Design reviews', { gradient: 'berry', background_color: '#9d174d' }),
    makeBoard(acme.id, 'Sprint template', { gradient: 'slate', background_color: '#334155', is_template: true, description: 'Backlog, To do, Doing, Review, Done' }),
    makeBoard(acme.id, 'Launch checklist', { gradient: 'mint', background_color: '#059669', is_template: true, description: 'Everything a release needs' }),
    makeBoard(personal.id, 'Home renovation', { gradient: 'peach', background_color: '#f97316' }),
  ];

  const lists: List[] = [];
  const cards: Card[] = [];
  const labels: Label[] = [];
  for (const board of boards) {
    for (const [i, color] of (['green', 'yellow', 'orange', 'red', 'purple', 'blue'] as const).entries()) {
      labels.push({ id: `${board.id}-l${i}`, board_id: board.id, name: ['Feature', 'Polish', 'Backend', 'Bug', 'Design', 'Infra'][i]!, color } as Label);
    }
    const titles = ['Backlog', 'To do', 'Doing', 'Review', 'Done'];
    titles.forEach((title, i) =>
      lists.push({
        id: `${board.id}-list${i}`,
        board_id: board.id,
        title,
        position: String.fromCharCode(98 + i),
        color: '',
        is_collapsed: false,
        wip_limit: null,
        is_done: title === 'Done',
        archived_at: null,
        version: 1,
        created_at: board.created_at,
        updated_at: board.updated_at,
      } as List),
    );
  }

  // Real rank keys (ascending), so moves can compute positions between them.
  let lastPos: string | null = null;
  const nextPos = () => (lastPos = between(lastPos, null));
  const card = (board: Board, listIndex: number, title: string, opts: Partial<Card> = {}): Card =>
    ({
      id: uid('ca4d'),
      board_id: board.id,
      list_id: `${board.id}-list${listIndex}`,
      title,
      description: '',
      position: nextPos(),
      start_date: null,
      due_date: null,
      due_complete: false,
      priority: 'normal',
      cover_attachment_id: null,
      cover_color: '',
      location_name: '',
      lat: null,
      lng: null,
      estimate_minutes: null,
      completed_at: listIndex === 4 ? iso(-30) : null,
      archived_at: null,
      created_by_id: 'u-demo',
      version: 1,
      label_ids: [],
      member_ids: [],
      checklist_items_total: 0,
      checklist_items_done: 0,
      comment_count: 0,
      attachment_count: 0,
      tracked_minutes: 0,
      custom_field_values: {},
      parent_id: null,
      cover_url: null,
      created_at: iso(-24 * 10),
      updated_at: iso(-2),
      ...opts,
    }) as Card;

  const [, roadmap, bugs, launch] = boards as [Board, Board, Board, Board];
  cards.push(
    card(sprint, 1, 'Drag-and-drop between boards', { start_date: iso(-24 * 2), due_date: iso(30), member_ids: ['u-demo'], priority: 'urgent', label_ids: [`${sprint.id}-l0`], custom_field_values: { 'cf-points': 8, 'cf-team': 'web' } }),
    card(sprint, 2, 'Fix: WebSocket reconnect storms', {
      start_date: iso(-24 * 4),
      due_date: iso(-20),
      member_ids: ['u-demo', 'u-alice'],
      priority: 'high',
      label_ids: [`${sprint.id}-l3`],
      comment_count: 2,
      description: 'Clients reconnect in lockstep after a deploy.\n\n- [x] Add jitter to the backoff\n- [ ] Cap at 30s\n\nSee `use-board-socket.ts`.',
      custom_field_values: { 'cf-points': 3, 'cf-team': 'platform' },
    }),
    card(sprint, 2, 'Command palette search ranking', { start_date: iso(-24), due_date: iso(52), member_ids: ['u-demo'], label_ids: [`${sprint.id}-l4`], checklist_items_total: 4, checklist_items_done: 1, cover_color: 'purple', custom_field_values: { 'cf-points': 5 } }),
    card(sprint, 3, 'Attachment uploads to S3', { start_date: iso(-24 * 6), due_date: iso(24 * 3), member_ids: ['u-bob'], label_ids: [`${sprint.id}-l2`, `${sprint.id}-l5`], attachment_count: 1, location_name: 'Berlin, Germany', lat: '52.520008', lng: '13.404954' }),
    card(sprint, 0, 'Webhook retries with backoff', { start_date: iso(24 * 4), due_date: iso(24 * 9), member_ids: ['u-demo'], location_name: 'Lisbon, Portugal', lat: '38.722252', lng: '-9.139337' }),
    card(sprint, 0, 'Onboarding checklist for new boards', { label_ids: [`${sprint.id}-l1`], priority: 'low' }),
    card(sprint, 1, 'Rate-limit the public API', { due_date: iso(24 * 12), member_ids: ['u-alice'], label_ids: [`${sprint.id}-l2`], priority: 'high', location_name: 'Toronto, Canada', lat: '43.653225', lng: '-79.383186' }),
    card(sprint, 4, 'LexoRank positions', { member_ids: ['u-demo'], completed_at: iso(-26) }),
    card(sprint, 4, 'Project scaffold and Docker setup', { member_ids: ['u-demo'], completed_at: iso(-24 * 3) }),
    card(roadmap, 1, 'Mobile apps: discovery', { due_date: iso(-50), member_ids: ['u-demo'], priority: 'high', description: 'Interview 5 customers about mobile use.' }),
    card(roadmap, 0, 'Guest access for clients', { due_date: iso(24 * 20) }),
    card(bugs, 1, 'Due date shows wrong timezone', { due_date: iso(5), member_ids: ['u-demo'], priority: 'urgent', label_ids: [`${bugs.id}-l3`] }),
    card(launch, 2, 'Write launch blog post', { due_date: iso(70), member_ids: ['u-demo', 'u-alice'] }),
  );

  const memberships = [demo, alice, bob].map((u, i) => ({
    workspace_id: acme.id,
    user: { id: u.id, email: u.email, username: u.username!, full_name: u.full_name!, avatar_url: null },
    role: (i === 0 ? 'admin' : i === 1 ? 'member' : 'guest') as Membership['role'],
    created_at: iso(-24 * 80),
  }));
  memberships.push({ ...memberships[0]!, workspace_id: personal.id });

  const actor = (u: User) => ({ id: u.id, email: u.email, username: u.username!, full_name: u.full_name!, avatar_url: null });
  const sprintCards = cards.filter((c) => c.board_id === sprint.id);
  const notifications: Db['notifications'] = [
    { id: 'n1', recipient_id: demo.id, type: 'mentioned', message: 'Alice Chen mentioned you on “Fix: WebSocket reconnect storms”', actor: actor(alice), board_id: sprint.id, card_id: sprintCards[1]!.id, url: '', data: {}, is_read: false, read_at: null, created_at: iso(-0.3) },
    { id: 'n2', recipient_id: demo.id, type: 'assigned', message: 'Bob Okafor added you to “Command palette search ranking”', actor: actor(bob), board_id: sprint.id, card_id: sprintCards[2]!.id, url: '', data: {}, is_read: false, read_at: null, created_at: iso(-3) },
    { id: 'n3', recipient_id: demo.id, type: 'due_soon', message: '“Drag-and-drop between boards” is due tomorrow', actor: null as unknown as Notification['actor'], board_id: sprint.id, card_id: sprintCards[0]!.id, url: '', data: {}, is_read: true, read_at: iso(-20), created_at: iso(-26) },
    { id: 'n4', recipient_id: demo.id, type: 'comment', message: 'Alice Chen commented on “Write launch blog post”', actor: actor(alice), board_id: launch.id, card_id: cards[cards.length - 1]!.id, url: '', data: {}, is_read: true, read_at: iso(-40), created_at: iso(-50) },
  ];

  return {
    users: [demo, alice, bob, twofa].map((u) => ({ ...u, password: MOCK_PASSWORD })),
    workspaces: [acme, personal],
    memberships,
    collections,
    boards,
    lists,
    cards,
    labels,
    notifications,
    invitations: [],
    ...detailSeed(sprint, sprintCards, [demo, alice]),
    mirrors: [],
    watching: new Set(),
  };
}

const summary = (u: User) => ({ id: u.id, email: u.email, username: u.username!, full_name: u.full_name!, avatar_url: null });

/** Custom fields, checklists, comments and a dependency on Sprint 24, so the card modal and views have something to show. */
function detailSeed(sprint: Board, cards: Card[], [demo, alice]: User[]) {
  const [dnd, ws, palette, s3] = cards as [Card, Card, Card, Card];
  const customFields: CustomFieldDef[] = [
    { id: 'cf-points', board_id: sprint.id, name: 'Story points', type: 'number', options: {}, position: 'b', show_on_front: true },
    {
      id: 'cf-team',
      board_id: sprint.id,
      name: 'Team',
      type: 'dropdown',
      options: { choices: [{ id: 'web', label: 'Web' }, { id: 'platform', label: 'Platform' }, { id: 'mobile', label: 'Mobile' }] },
      position: 'c',
      show_on_front: false,
    },
  ];
  const item = (checklist_id: string, i: number, text: string, is_done: boolean) => ({ id: `${checklist_id}-i${i}`, checklist_id, text, is_done, assignee_id: null, due_date: null, position: String.fromCharCode(98 + i) });
  const checklists: Checklist[] = [
    {
      id: 'cl-palette',
      card_id: palette.id,
      title: 'Ranking',
      position: 'b',
      items: [item('cl-palette', 0, 'Collect sample queries', true), item('cl-palette', 1, 'Weight title matches higher', false), item('cl-palette', 2, 'Boost recently viewed boards', false), { ...item('cl-palette', 3, 'Ship behind a flag', false), due_date: iso(24 * 2) }],
    },
  ];
  const comments: Comment[] = [
    { id: 'cm-1', card_id: ws.id, author: summary(alice!), body: 'Seeing this again after the last deploy — @demo can you take a look?', created_at: iso(-5), edited_at: null, reactions: [{ emoji: '👀', count: 1, user_ids: ['u-demo'] }] },
    { id: 'cm-2', card_id: ws.id, author: summary(demo!), body: 'On it. Adding **jitter** to the backoff.', created_at: iso(-4), edited_at: null, reactions: [] },
  ];
  const attachments: Attachment[] = [
    { id: 'at-1', card_id: s3.id, name: 'upload-flow.pdf', mime: 'application/pdf', size: 248_000, is_link: false, url: '#', scan_status: 'clean', uploaded_by_id: 'u-bob', created_at: iso(-30) },
  ];
  const dependencies: Dependency[] = [{ id: 'dep-1', blocking_card_id: s3.id, blocked_card_id: dnd.id, created_at: iso(-24) }];
  const activity: Activity[] = [
    { id: 'ac-1', board_id: sprint.id, card_id: ws.id, actor: summary(alice!), verb: 'comment.created', message: `commented on “${ws.title}”`, data: {}, created_at: iso(-5) },
    { id: 'ac-2', board_id: sprint.id, card_id: dnd.id, actor: summary(demo!), verb: 'card.moved', message: `moved “${dnd.title}” to To do`, data: {}, created_at: iso(-8) },
  ];
  return { customFields, checklists, comments, attachments, dependencies, activity, timeEntries: [] as TimeEntry[] };
}

export let db: Db = seed();

export function resetDb() {
  db = seed();
  resetAutomation();
  resetBoardAdmin();
  resetAccount();
  resetAdmin();
}

/** Replace the data (tests: an empty workspace, 20 boards, …). */
export function setDb(update: (db: Db) => void) {
  update(db);
}
