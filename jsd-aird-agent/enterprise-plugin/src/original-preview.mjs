/** Authorized, version-validated PDF bytes owned by one workbench registration. */
export function createOriginalPreviewCache(read, {maxBytes = 32 * 1024 * 1024, maxFiles = 2, idleMillis = 90000} = {}) {
  const files = new Map();
  const lifetime = new AbortController();
  let bytes = 0;
  function discard(key) {
    const entry = files.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    for (const [signal, release] of entry.readers) signal.removeEventListener('abort', release);
    bytes -= entry.content.data.byteLength;
    files.delete(key);
  }
  function retain(key, version, content, signal) {
    let entry = files.get(key);
    if (entry?.version !== version || entry?.content !== content) {
      discard(key);
      if (!version || content.data.byteLength > maxBytes) return;
      entry = {version, content, readers:new Map()};
      bytes += content.data.byteLength;
    }
    clearTimeout(entry.timer);
    const current = entry;
    const release = () => {
      current.readers.delete(signal);
      if (!current.readers.size && files.get(key) === current) {
        current.timer = setTimeout(()=>discard(key), idleMillis);
      }
    };
    current.readers.set(signal, release);
    signal.addEventListener('abort', release, {once:true});
    files.delete(key);
    files.set(key, entry);
    while (files.size > maxFiles || bytes > maxBytes) discard(files.keys().next().value);
  }
  return {
    async load(address, signal) {
      signal = AbortSignal.any([signal, lifetime.signal]);
      signal.throwIfAborted();
      const key = address.split('#')[0];
      const cached = files.get(key);
      try {
        let {response} = await read(key, signal, cached?.version);
        signal.throwIfAborted();
        if (response.status === 304) {
          if (cached && response.headers.get('etag') === cached.version) {
            retain(key, cached.version, cached.content, signal);
            return {response, content:cached.content};
          }
          discard(key);
          ({response} = await read(key, signal));
        }
        if (!response.ok) { discard(key); return {response}; }
        if (response.headers.get('content-type')?.split(';')[0].trim() !== 'application/pdf') {
          discard(key);
          return {response};
        }
        const content = {kind:'bytes', data:new Uint8Array(await response.arrayBuffer())};
        signal.throwIfAborted();
        retain(key, response.headers.get('etag'), content, signal);
        return {response, content};
      } catch (error) {
        if (!signal.aborted) discard(key);
        throw error;
      }
    },
    dispose() { lifetime.abort(); for (const key of files.keys()) discard(key); },
  };
}
