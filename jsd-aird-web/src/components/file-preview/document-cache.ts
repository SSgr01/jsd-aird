import type { PDFDocumentLoadingTask } from 'pdfjs-dist';
import type { renderAsync as renderDocxAsync } from 'docx-preview';

async function fingerprint(bytes: ArrayBuffer) {
  const hash = await globalThis.crypto?.subtle?.digest('SHA-256', bytes);
  return hash && new Uint8Array(hash).join('.');
}

type Entry = { task: PDFDocumentLoadingTask; users: number; timer?: ReturnType<typeof setTimeout> };
const documents = new Map<string, Entry>();

function discard(key: string, entry: Entry) {
  if (documents.get(key) === entry) documents.delete(key);
  clearTimeout(entry.timer);
  void entry.task.destroy();
}

export function openPdf(source: Blob | string) {
  const controller = new AbortController();
  const { signal } = controller;
  let release = () => {};
  const promise = (async () => {
    const library = import('pdfjs-dist/legacy/build/pdf.mjs');
    let key = '';
    let bytes: ArrayBuffer | undefined;
    let versionCheck: Promise<string> | undefined;
    if (typeof source === 'string') {
      if (/^\/api\/v1\/(files|knowledge\/documents)\/.+\/content$/.test(source)) {
        versionCheck = fetch(source, { method: 'HEAD', cache: 'no-store', signal })
          .then(info => info.ok && !info.redirected ? info.headers.get('etag') : null)
          .then(version => version ? source + '|' + version : '').catch(() => '');
        if (Array.from(documents.keys()).some(id => id.startsWith(source + '|'))) key = await versionCheck;
      }
    } else {
      bytes = await source.arrayBuffer();
      key = await fingerprint(bytes) || '';
    }
    const pdfjs = await library;
    signal.throwIfAborted();
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).toString();
    let entry = documents.get(key);
    if (!entry) {
      const assetBase = new URL(`${import.meta.env.BASE_URL}assets/pdfjs/${pdfjs.version}/`, document.baseURI).href;
      const assetOptions = {
        wasmUrl: assetBase + 'wasm/',
        cMapUrl: assetBase + 'cmaps/',
        standardFontDataUrl: assetBase + 'standard_fonts/',
        iccUrl: assetBase + 'iccs/',
      };
      const input = typeof source === 'string'
        ? { url: source, withCredentials: true, disableStream: true, disableAutoFetch: true, rangeChunkSize: 524288 }
        : { data: new Uint8Array(bytes!) };
      const task = pdfjs.getDocument({ ...assetOptions, ...input });
      entry = { task, users: 0 };
      if (key) documents.set(key, entry);
      else if (versionCheck) {
        const created = entry;
        void versionCheck.then(id => {
          if (id && created.users && !documents.has(id)) {
            key = id;
            documents.set(id, created);
          }
        });
      }
    }
    const current = entry;
    clearTimeout(current.timer);
    current.users++;
    release = () => {
      if (--current.users) return;
      if (!key || documents.get(key) !== current) return discard(key, current);
      for (const [otherKey, other] of documents) {
        if (other !== current && !other.users) discard(otherKey, other);
      }
      current.timer = setTimeout(() => discard(key, current), 90000);
    };
    try {
      return await current.task.promise;
    } catch (error) {
      if (documents.get(key) === current) documents.delete(key);
      if (!current.users && current.timer) discard(key, current);
      throw error;
    }
  })();
  return { promise, destroy() {
    if (!controller.signal.aborted) { controller.abort(); release(); }
  } };
}

let word: { key: string; body: Node[]; styles: Node[] } | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;
function copy(container: HTMLElement) {
  return Array.from(container.childNodes, node => node.cloneNode(true));
}

export async function renderWord(blob: Blob, body: HTMLElement, styles: HTMLElement,
  options: Parameters<typeof renderDocxAsync>[3]) {
  const hash = blob.size <= 12 * 1024 * 1024 && typeof blob.arrayBuffer === 'function' && await fingerprint(await blob.arrayBuffer());
  const key = hash && hash + JSON.stringify(options);
  if (key && word?.key === key) {
    body.replaceChildren(...word.body.map(node => node.cloneNode(true)));
    if (styles !== body) styles.replaceChildren(...word.styles.map(node => node.cloneNode(true)));
    return;
  }
  const { renderAsync } = await import('docx-preview');
  await renderAsync(blob, body, styles, { ...options, useBase64URL: true });
  if (key && body.hasChildNodes() && body.getElementsByTagName('*').length < 25000) {
    word = { key, body: copy(body), styles: styles === body ? [] : copy(styles) };
    clearTimeout(expiry);
    expiry = setTimeout(() => { word = undefined; }, 90000);
  }
}
