import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

const compress = promisify(gzip);
const maxBytes = 32 * 1024 * 1024;

export function entryAsset(target) {
  if (/^\/assets\/(?:index|vendor)-[\w-]{8,}\.js$/.test(target)) return /(?:javascript|ecmascript)/i;
  if (/^\/assets\/[\w-]+-[\w-]{8,}\.css$/.test(target)) return /^text\/css\b/i;
}

function acceptsGzip(header = '') {
  const encodings = new Map(header.toLowerCase().split(',').map(value => {
    const [encoding, ...params] = value.trim().split(';');
    const quality = params.map(param => /^\s*q\s*=\s*(\S+)\s*$/.exec(param)).find(Boolean);
    return [encoding.trim(), quality ? Number(quality[1]) : 1];
  }));
  return (encodings.get('gzip') ?? encodings.get('*') ?? 0) > 0;
}

export async function entryAssetResponse(req, reply, headers, contentType, branded) {
  if (reply.statusCode !== 200 || !contentType.test(String(headers['content-type'] || ''))
    || (headers['content-encoding'] && headers['content-encoding'] !== 'identity')) return;
  let bytes = branded;
  if (bytes === undefined) {
    const chunks = [];
    let length = 0;
    for await (const chunk of reply) {
      length += chunk.length;
      if (length > maxBytes) throw new Error('UI_RESOURCE_TOO_LARGE');
      chunks.push(chunk);
    }
    bytes = Buffer.concat(chunks);
  }
  const etag = 'W/"' + createHash('sha256').update(bytes).digest('base64url') + '"';
  headers.etag = etag;
  headers['cache-control'] = 'private, no-cache';
  const vary = String(headers.vary || '').split(',').map(value => value.trim()).filter(Boolean);
  if (!vary.some(value => ['accept-encoding', '*'].includes(value.toLowerCase()))) vary.push('Accept-Encoding');
  headers.vary = vary.join(', ');
  for (const name of ['content-encoding', 'content-length', 'transfer-encoding', 'last-modified', 'accept-ranges']) delete headers[name];
  const validators = String(req.headers['if-none-match'] || '').split(',').map(value => value.trim());
  if (validators.some(value => value === '*' || value.replace(/^W\//, '') === etag.slice(2))) {
    return { status: 304 };
  }
  if (bytes.length >= 1024 && acceptsGzip(req.headers['accept-encoding'])) {
    bytes = await compress(bytes);
    headers['content-encoding'] = 'gzip';
  }
  headers['content-length'] = String(bytes.length);
  return { status: 200, body: bytes };
}
