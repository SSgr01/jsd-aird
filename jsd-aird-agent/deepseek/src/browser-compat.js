(() => {
  if (typeof Promise.withResolvers !== 'function') {
    Object.defineProperty(Promise, 'withResolvers', {
      configurable: true,
      writable: true,
      value: function withResolvers() {
        let resolve, reject, initialized = false;
        const promise = new this((onResolve, onReject) => {
          if (initialized) throw new TypeError('Promise executor already initialized');
          initialized = true;
          resolve = onResolve;
          reject = onReject;
        });
        if (typeof resolve !== 'function' || typeof reject !== 'function') throw new TypeError('Invalid Promise executor');
        return { promise, resolve, reject };
      },
    });
  }

  if (typeof AbortSignal.any !== 'function') {
    const aborted = Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'aborted').get;
    Object.defineProperty(AbortSignal, 'any', {
      configurable: true,
      writable: true,
      value: function any(signals) {
        const sources = [...new Set([...signals])];
        const controller = new AbortController();
        const states = sources.map(signal => aborted.call(signal));
        const first = states.indexOf(true);
        if (first !== -1) {
          controller.abort(sources[first].reason);
          return controller.signal;
        }
        function onAbort(event) {
          if (!aborted.call(event.currentTarget)) return;
          for (const source of sources) source.removeEventListener('abort', onAbort);
          controller.abort(event.currentTarget.reason);
        }
        for (const source of sources) source.addEventListener('abort', onAbort);
        return controller.signal;
      },
    });
  }
})();
