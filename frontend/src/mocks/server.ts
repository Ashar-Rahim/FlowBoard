import { ws } from 'msw';
import { db } from './db';
import { setupServer } from 'msw/node';
import { handlers } from './handlers';

const boardSocket = ws.link('*/ws/boards/:boardId');

/** A quiet ws/me/ socket: tests drive live updates directly when they need them. */
const userSocket = ws.link('*/ws/me');

/** The same handlers, for Vitest. */
export const server = setupServer(
  ...handlers,
  userSocket.addEventListener('connection', () => {}),
  // A board socket that only says hello: tests apply events to the store directly.
  boardSocket.addEventListener('connection', ({ client, params }) => {
    // Like the server: observers (and closed boards) get a read-only socket.
    const board = db.boards.find((b) => b.id === params.boardId);
    client.send(JSON.stringify({ type: 'hello', seq: 1, can_edit: board?.my_role !== 'observer', presence: [], heartbeat_interval: 25 }));
  }),
);
