import { Select } from 'antd';
import { useEffect, useState } from 'react';

type PagesApi = {
  completedPages: (signal: AbortSignal) => Promise<number[]>;
};
const noPages: number[] = [];

export function useTranslatedPdfPages(api: PagesApi | undefined, refresh = 0) {
  const [loaded, setLoaded] = useState<{ api: PagesApi; pages: number[] }>();
  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const pagesApi = api;
    async function load() {
      try {
        if (!document.hidden) {
          const pages = await pagesApi.completedPages(controller.signal);
          if (!controller.signal.aborted) setLoaded(previous => {
            if (previous && previous.api === pagesApi && previous.pages.length === pages.length
                && previous.pages.every((page, index) => page === pages[index])) return previous;
            return { api: pagesApi, pages };
          });
        }
      } catch {
        // Keep the last successful list during a transient read failure.
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(load, 5000);
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [api, refresh]);
  return loaded && loaded.api === api ? loaded.pages : noPages;
}

export function TranslatedPdfPages({ pages, page, onChange }: {
  pages: number[];
  page: number;
  onChange: (page: number) => void;
}) {
  if (!pages.length) return null;
  return <Select<number> className="knowledge-translated-pages" size="small" showSearch
    aria-label="已完成的译文页" placeholder="已完成页" value={pages.includes(page) ? page : undefined}
    optionFilterProp="label" options={pages.map(value => ({ value, label: `第 ${value} 页` }))}
    onChange={onChange} />;
}
