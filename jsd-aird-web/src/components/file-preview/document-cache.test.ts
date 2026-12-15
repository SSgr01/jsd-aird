import { expect, it, vi, afterEach } from 'vitest';
import { openPdf, renderWord } from './document-cache';

const mocks = vi.hoisted(() => ({
  destroy: vi.fn(),
  parse: vi.fn(() => ({ promise: Promise.resolve({}), destroy: mocks.destroy })),
  word: vi.fn((_file: Blob, body: HTMLElement) => { body.textContent = 'original'; }),
}));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({ GlobalWorkerOptions: {}, getDocument: mocks.parse }));
vi.mock('docx-preview', () => ({ renderAsync: mocks.word }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('revalidates PDF versions and expires unused tasks', async () => {
  vi.useFakeTimers();
  let version = 'a';
  vi.stubGlobal('fetch', async () => ({ ok: true, headers: { get: () => version } }));
  for (const id of ['a', 'a', 'b']) {
    version = id;
    const handle = openPdf('/api/v1/files/123/content');
    await handle.promise;
    handle.destroy();
  }
  expect(mocks.parse).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(91000);
  expect(mocks.destroy).toHaveBeenCalledTimes(2);
});

it('restores Word content independently of later DOM changes', async () => {
  vi.stubGlobal('crypto', { subtle: { digest: async (_: string, bytes: ArrayBuffer) => bytes } });
  const body = document.createElement('div');
  const blob = Object.assign(new Blob(), { arrayBuffer: async () => new Uint8Array([1]).buffer });
  await renderWord(blob, body, body, {});
  body.textContent = 'highlight';
  await renderWord(blob, body, body, {});
  expect(body.textContent).toBe('original');
  expect(mocks.word).toHaveBeenCalledTimes(1);
});
