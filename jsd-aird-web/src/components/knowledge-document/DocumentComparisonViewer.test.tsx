import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DocumentComparisonViewer } from './DocumentComparisonViewer';

let observedWidth = 1200;
let resizeContainer: (width: number) => void = () => undefined;

describe('DocumentComparisonViewer', () => {
  beforeEach(() => {
    observedWidth = 1200;
    Object.defineProperty(globalThis, 'ResizeObserver', {
      configurable: true,
      value: class {
        private readonly callback: ResizeObserverCallback;
        constructor(callback: ResizeObserverCallback) { this.callback = callback; }
        observe(target: Element) {
          resizeContainer = (width: number) => this.callback([{ target, contentRect: { width } } as ResizeObserverEntry], this);
          resizeContainer(observedWidth);
        }
        disconnect() {}
        unobserve() {}
      },
    });
  });

  it('shows original evidence and confirmed result together on a wide container', () => {
    render(<DocumentComparisonViewer original={<div>原文件证据</div>} result={<div>完整确认内容</div>} />);

    expect(screen.getByText('原文件证据')).toBeInTheDocument();
    expect(screen.getByText('完整确认内容')).toBeInTheDocument();
    expect(screen.getByRole('separator', { name: '调整原文件与解析结果的宽度' })).toBeInTheDocument();
  });

  it('opens a published document in one pane and loads the original on demand', () => {
    render(<DocumentComparisonViewer reader={{ hasResult: true, showPaneTitles: false }} resultTabLabel="确认内容" resultTitle="确认内容"
      original={<div>原文件证据</div>} result={<div>完整确认内容</div>} />);

    expect(screen.getByText('完整确认内容')).toBeVisible();
    expect(screen.queryByText('原文件证据')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: '双栏对照' }));
    const source = screen.getByText('原文件证据');
    expect(source).toBeVisible();
    expect(screen.getByRole('separator')).toBeVisible();
    expect(screen.getByRole('region', { name: '原文件' }).querySelector('header')).toBeNull();
    expect(screen.getByRole('region', { name: '确认内容' }).querySelector('header')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: '确认内容' }));
    expect(source).not.toBeVisible();
    fireEvent.click(screen.getByRole('radio', { name: '原文件' }));
    expect(screen.getByText('原文件证据')).toBe(source);
    expect(source).toBeVisible();
  });

  it('selects the translated pane and reports the mode change when a split becomes too narrow', () => {
    const onViewChange = vi.fn();
    render(<DocumentComparisonViewer preferOriginal originalTitle="原文" resultTabLabel="译文"
      reader={{ hasResult: true, view: 'compare', onViewChange }}
      original={<div>Source page</div>} result={<div>Translated page</div>} />);

    expect(screen.getByRole('separator')).toBeVisible();
    act(() => resizeContainer(390));
    expect(onViewChange).toHaveBeenCalledWith('result');
    expect(screen.queryByRole('radio', { name: '双栏对照' })).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '译文' })).toBeChecked();
    expect(screen.getByText('Source page')).not.toBeVisible();
    expect(screen.getByText('Translated page')).toBeVisible();
  });

  it('keeps a resizable split in a narrow embedded reader', () => {
    const onViewChange = vi.fn();
    render(<DocumentComparisonViewer reader={{ hasResult: true, compact: true, view: 'compare', onViewChange }}
      original={<div>Source page</div>} result={<div>Translated page</div>} />);

    act(() => resizeContainer(390));

    const divider = screen.getByRole('separator');
    expect(divider).toBeVisible();
    expect(divider.parentElement).not.toHaveClass('knowledge-comparison--narrow');
    expect(screen.getByText('Source page')).toBeVisible();
    expect(screen.getByText('Translated page')).toBeVisible();
    expect(onViewChange).not.toHaveBeenCalled();
    expect(divider).toHaveAttribute('aria-valuenow', '50');
    fireEvent.keyDown(divider, { key: 'ArrowRight' });
    expect(divider).toHaveAttribute('aria-valuenow', '53');
  });

  it('switches panes instead of squeezing them when the comparison container is narrow', async () => {
    observedWidth = 790;
    render(<DocumentComparisonViewer original={<div>原文件证据</div>} result={<div>完整确认内容</div>} />);

    expect(screen.getByText('完整确认内容')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /原文件/ }));
    expect(await screen.findByText('原文件证据')).toBeInTheDocument();
    expect(screen.getByText('完整确认内容').closest('section')).toHaveAttribute('hidden');
  });

  it('starts with the original on narrow screens when the result is unavailable, and allows switching', () => {
    observedWidth = 390;
    render(<DocumentComparisonViewer preferOriginal original={<div>原文件证据</div>} result={<div>等待处理</div>} />);
    expect(screen.getByText('原文件证据')).toBeVisible();
    expect(screen.getByText('等待处理')).not.toBeVisible();
    fireEvent.click(screen.getByRole('radio', { name: /解析结果/ }));
    expect(screen.getByText('等待处理')).toBeVisible();
  });

  it('keeps both document instances and edits when resizing across the single-pane breakpoint', () => {
    render(<DocumentComparisonViewer original={<textarea aria-label="原文" defaultValue="原始记录" />} result={<textarea aria-label="校对内容" defaultValue="初始草稿" />} />);
    const source = screen.getByRole('textbox', { name: '原文' });
    const result = screen.getByRole('textbox', { name: '校对内容' });
    fireEvent.change(result, { target: { value: '未保存的校对修改' } });
    act(() => resizeContainer(790));
    expect(screen.getByRole('textbox', { name: '校对内容' })).toBe(result);
    fireEvent.click(screen.getByRole('radio', { name: /原文件/ }));
    expect(screen.getByRole('textbox', { name: '原文' })).toBe(source);
    act(() => resizeContainer(1200));
    expect(screen.getByRole('textbox', { name: '校对内容' })).toBe(result);
    expect(result).toHaveValue('未保存的校对修改');
  });

  it('supports keyboard resizing and resets to the default split with Home', () => {
    render(<DocumentComparisonViewer original={<div>原文件证据</div>} result={<div>完整确认内容</div>} />);
    const divider = screen.getByRole('separator', { name: '调整原文件与解析结果的宽度' });

    fireEvent.keyDown(divider, { key: 'ArrowRight' });
    expect(divider).toHaveAttribute('aria-valuenow', '47');
    fireEvent.keyDown(divider, { key: 'Home' });
    expect(divider).toHaveAttribute('aria-valuenow', '44');
  });

  it('can focus one pane and restore the split without unmounting the other pane', () => {
    render(<DocumentComparisonViewer original={<div>原文件证据</div>} result={<div>完整确认内容</div>} />);

    fireEvent.click(screen.getByRole('button', { name: '仅看解析结果' }));
    expect(screen.getByText('原文件证据').closest('section')).toHaveAttribute('hidden');
    expect(screen.getByText('完整确认内容')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '恢复双栏' }));
    expect(screen.getByText('原文件证据').closest('section')).not.toHaveAttribute('hidden');
    expect(screen.getByRole('separator', { name: '调整原文件与解析结果的宽度' })).toBeInTheDocument();
  });
});
