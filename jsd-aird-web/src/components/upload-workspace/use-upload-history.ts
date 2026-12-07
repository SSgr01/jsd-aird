import { useEffect, useState } from 'react';
import { App } from 'antd';
import { invalidateDomains } from '@/services/query/query-client';
import { useBusinessQuery } from '@/services/query/use-business-query';
import type { PageResponse } from '@/types/api';

export interface UploadHistoryParams {
  page: number;
  size: number;
  status: string;
  keyword: string;
}

export function useUploadHistory<T>(
  domain: string,
  read: (params: UploadHistoryParams, signal: AbortSignal) => Promise<PageResponse<T>>,
) {
  const { message } = App.useApp();
  const [query, setQuery] = useState<UploadHistoryParams>({ page: 1, size: 8, status: 'ALL', keyword: '' });
  const [search, setSearch] = useState('');
  const keyword = search.trim();
  const searching = keyword !== query.keyword;

  useEffect(() => {
    if (!searching) return;
    const timer = window.setTimeout(() => setQuery((current) => ({ ...current, keyword, page: 1 })), 250);
    return () => window.clearTimeout(timer);
  }, [keyword, searching]);

  const history = useBusinessQuery(domain, { ...query }, (signal) => read(query, signal), { live: false });
  const lastPage = Math.max(1, history.data?.totalPages ?? 1);
  const beyondLastPage = Boolean(history.data && query.page > lastPage);
  useEffect(() => {
    if (beyondLastPage) setQuery((current) => current === query ? { ...current, page: lastPage } : current);
  }, [beyondLastPage, lastPage, query]);

  useEffect(() => {
    if (history.isLoadingError) void message.error(history.error.message || '上传记录加载失败');
  }, [history.error, history.isLoadingError, message]);

  const loading = searching || beyondLastPage || history.isPending;
  return {
    items: loading ? [] : history.data?.items ?? [],
    loading,
    status: query.status,
    search,
    setSearch,
    setStatus: (status: string) => setQuery((current) => ({ ...current, status, keyword, page: 1 })),
    pagination: { current: query.page, pageSize: query.size, total: searching ? 0 : history.data?.total ?? 0 },
    setPage: (page: number, size: number) =>
      setQuery((current) => ({ ...current, size, page: size === current.size ? page : 1 })),
    refresh: () => history.refetch({ cancelRefetch: false }),
    refreshAfterWrite: () => invalidateDomains([domain]),
  };
}
