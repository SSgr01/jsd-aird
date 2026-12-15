import { randomUUID } from 'node:crypto';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const language = /^[a-z]{2,3}(?:-[a-z]{2,4})?$/i;
const extensions = new Map([
  ['application/vnd.ms-powerpoint', 'ppt'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx'],
]);

export function translationPreviewSource(url) {
  const side = url.pathname.split('/').at(-1);
  if (side !== 'original' && side !== 'content') return;
  const query = new URLSearchParams({ pdf: 'false' });
  for (const key of ['uploadId', 'documentId', 'versionId', 'sourceLanguage', 'targetLanguage']) {
    const values = url.searchParams.getAll(key);
    if (!values.length) continue;
    if (values.length !== 1 || !(key.endsWith('Id') ? uuid : language).test(values[0])) return;
    query.set(key, values[0]);
  }
  if (query.has('uploadId') ? query.has('documentId') || query.has('versionId')
    : !query.has('documentId') || !query.has('versionId')) return;
  return '/api/v1/translations/' + side + '?' + query;
}

async function readBounded(stream, signal, maxBytes) {
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > maxBytes) throw new RangeError('TRANSLATION_PREVIEW_TOO_LARGE');
      chunks.push(value);
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

export async function serveTranslationPreview(req, res, office, javaUrl) {
  const source = translationPreviewSource(new URL(req.url, 'http://local'));
  if (req.method !== 'GET' || !source) { res.writeHead(400).end(); return; }
  if (!office || !javaUrl) { res.writeHead(503).end(); return; }
  const lifetime = new AbortController();
  res.once('close', () => lifetime.abort());
  const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(120000)]);
  let response;
  try {
    response = await fetch(new URL(source, javaUrl), {
      headers: { cookie: req.headers.cookie || '', 'accept-encoding': 'identity' },
      redirect: 'error',
      signal,
    });
    if (!response.ok) { res.writeHead(response.status).end(); return; }
    const extension = extensions.get(response.headers.get('content-type')?.split(';')[0]);
    if (!extension || !response.body) { res.writeHead(415).end(); return; }
    const length = response.headers.get('content-length');
    const version = response.headers.get('etag') || randomUUID();
    const result = await office.convert({
      extension, priority: 'foreground',
      source: {
        key: new URL(source, javaUrl).href, version,
        ...(length && /^\d+$/.test(length) ? { bytes: Number(length) } : {}),
        async read(readSignal, maxBytes) {
          const bytes = await readBounded(response.body, readSignal, maxBytes);
          return { bytes, version };
        },
      },
    }, signal);
    signal.throwIfAborted();
    res.writeHead(200, {
      'content-type': 'application/pdf', 'content-length': result.pdf.byteLength,
      'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
    }).end(result.pdf);
  } catch (error) {
    if (!res.destroyed && !res.headersSent) {
      const status = error instanceof RangeError || error?.code === 'input-too-large' ? 413 : 503;
      res.writeHead(status).end();
    }
  } finally {
    if (response?.body && !response.body.locked) void response.body.cancel().catch(() => {});
  }
}
