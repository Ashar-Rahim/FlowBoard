import { setupWorker } from 'msw/browser';
import { browserHandlers } from './handlers';

/** Service worker for `npm run dev:mock`. Sign in with demo@flowboard.local / flowboard123. */
export const worker = setupWorker(...browserHandlers);
