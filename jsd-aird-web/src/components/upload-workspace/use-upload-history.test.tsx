import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { App } from 'antd';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { queryClient } from '@/services/query/query-client';
import { useAuthStore } from '@/stores/auth-store';
import { useUploadHistory, type UploadHistoryParams } from './use-upload-history';

const originalAuth = useAuthStore.getState();

afterEach(() => {
  cleanup();
  queryClient.clear();
  useAuthStore.setState(originalAuth);
});

it('requests the selected server page and resets search and status changes to the first page', async () => {
  const user = {
    userId: 'test-user', organizationId: 'test-org', organizationName: 'Test', username: 'tester',
    displayName: 'Tester', status: 'ACTIVE', authVersion: 1, permissions: [],
  } satisfies NonNullable<typeof originalAuth.user>;
  useAuthStore.setState({ user, status: 'authenticated', validate: async () => user });
  const read = vi.fn(async ({ page, size, keyword }: UploadHistoryParams, _signal: AbortSignal) => ({
    items: [keyword || `page-${page}`], page, size, total: keyword ? 1 : 825, totalPages: keyword ? 1 : 104,
  }));
  const { result } = renderHook(() => useUploadHistory('test-upload-history', read), {
    wrapper: ({ children }: { children: ReactNode }) => <App>{children}</App>,
  });
  await waitFor(() => expect(result.current.items).toEqual(['page-1']));
  expect(result.current.pagination.total).toBe(825);
  act(() => result.current.setPage(104, 8));
  await waitFor(() => expect(result.current.items).toEqual(['page-104']));
  act(() => result.current.setSearch(' Archive 100% '));
  await waitFor(() => expect(result.current.items).toEqual(['Archive 100%']));
  expect(read).toHaveBeenLastCalledWith({ page: 1, size: 8, status: 'ALL', keyword: 'Archive 100%' }, expect.any(AbortSignal));
  act(() => result.current.setStatus('FAILED'));
  await waitFor(() => expect(read).toHaveBeenLastCalledWith(
    { page: 1, size: 8, status: 'FAILED', keyword: 'Archive 100%' }, expect.any(AbortSignal),
  ));
});
