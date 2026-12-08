import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll } from 'vitest';
import { resetDb } from '@/mocks/db';
import { resetSession } from '@/mocks/handlers';
import { server } from '@/mocks/server';
import { useAuthStore } from '@/stores/auth';
import { useUiStore } from '@/stores/ui';

// jsdom lacks these browser APIs that Radix and our ThemeProvider use.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
window.ResizeObserver ??= ResizeObserverStub;

// Radix pointer-capture and scroll APIs, missing in jsdom.
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};
Element.prototype.setPointerCapture ??= () => {};
Element.prototype.scrollIntoView ??= () => {};
window.scrollTo = () => {};

// jsdom's Blob has no text()/arrayBuffer()/stream(), so Node's fetch uploads it empty.
const readBlob = (b: Blob) =>
  new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(b);
  });
Blob.prototype.arrayBuffer ??= function (this: Blob) {
  return readBlob(this);
};
Blob.prototype.text ??= async function (this: Blob) {
  return new TextDecoder().decode(await readBlob(this));
};
Blob.prototype.stream ??= function (this: Blob) {
  const bytes = readBlob(this);
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(new Uint8Array(await bytes));
      controller.close();
    },
  });
} as Blob['stream'];

// Lazy route chunks (editor, dnd) can take a while to transform when workers run in parallel.
configure({ asyncUtilTimeout: 5000 });

const initialUi = useUiStore.getState();

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetDb();
  resetSession();
  localStorage.clear();
  useAuthStore.setState({ status: 'unknown', user: null, accessToken: null });
  useUiStore.setState(initialUi, true);
});
afterAll(() => server.close());
