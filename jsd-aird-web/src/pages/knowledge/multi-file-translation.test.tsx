import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMultiFileTranslation } from './multi-file-translation.mjs';

const MultiFileTranslation = createMultiFileTranslation(React);
const sources = ['first.md', 'second.md'].map((name) => ({ name, pdf: false }));

afterEach(() => vi.unstubAllGlobals());

function mockSubmission(rejectSecond = false) {
  const submitted: string[] = [];
  const requests = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/csrf')) return Response.json({ data: { token: 'test-csrf' } });
    if (url.includes('/check?')) return Response.json({ data: {} });
    if (url.endsWith('/jobs') && init.method === 'POST') {
      const { name } = JSON.parse(String(init.body));
      submitted.push(name);
      if (rejectSecond && name === 'second.md') {
        rejectSecond = false;
        return Response.json({ message: '服务繁忙，请重试' }, { status: 503 });
      }
      return Response.json({ data: { status: 'READY' } });
    }
    throw new Error(`Unexpected translation request: ${url}`);
  });
  vi.stubGlobal('fetch', requests);
  return { requests, submitted };
}

async function submitSelected() {
  const submit = screen.getByRole('button', { name: '提交翻译' });
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);
}

function completedSession(withFailure = false) {
  const state = {
    rows: ['first.md', 'second.md', ...(withFailure ? ['third.md'] : [])].map((name, key) => ({
      key, name, pdf: false, sourceLanguage: 'en', checked: true,
      status: key === 2 ? 'FAILED' : 'SUCCEEDED',
    })),
    target: 'zh-CN',
    defaultSource: 'en',
    started: true,
  };
  return { read: () => state, subscribe: () => () => {} };
}

describe('batch translation results', () => {
  it('uses conversation file links and keeps the retry for a failed file', () => {
    render(<MultiFileTranslation sources={[]} retainedSession={completedSession(true)}
      renderConversationResults={(links) => links.map(([query, name]) => (
        <a key={query} href={`/render/translation?${query}`}>{name}</a>
      ))} />);

    expect(screen.getByRole('link', { name: 'first.md' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'second.md' })).toBeVisible();
    expect(screen.queryByText(/打开译文|下载译文|打包下载/)).not.toBeInTheDocument();

    const progress = within(screen.getByRole('region', { name: '翻译进度' }));
    expect(progress.queryByText('first.md')).not.toBeInTheDocument();
    expect(progress.getByText('third.md')).toBeVisible();
    expect(progress.getByRole('button', { name: '重试' })).toBeVisible();
  });

  it('hands queued knowledge files back to the list when the submissions succeed', async () => {
    const { requests } = mockSubmission();
    const settled = vi.fn();
    render(<MultiFileTranslation sources={sources} onSubmitSettled={settled} />);

    await submitSelected();
    await waitFor(() => expect(settled).toHaveBeenCalledExactlyOnceWith(true));
    expect(screen.queryByRole('region', { name: '翻译文件' })).not.toBeInTheDocument();
    expect(requests.mock.calls.some(([url]) => url.includes('/jobs?'))).toBe(false);
  });

  it('keeps only rejected submissions in the dialog and retries only those files', async () => {
    const { submitted } = mockSubmission(true);
    const settled = vi.fn();
    render(<MultiFileTranslation sources={sources} onSubmitSettled={settled} />);

    await submitSelected();
    await waitFor(() => expect(settled).toHaveBeenLastCalledWith(false));
    expect(screen.getByText('服务繁忙，请重试')).toBeVisible();
    expect(screen.queryByText('first.md')).not.toBeInTheDocument();
    const numberOfRequests = submitted.length;
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(settled).toHaveBeenLastCalledWith(true));
    expect(submitted.slice(numberOfRequests)).toEqual(['second.md']);
  });
});
