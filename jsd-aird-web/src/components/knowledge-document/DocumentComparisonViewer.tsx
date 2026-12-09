import { FileTextOutlined, FormOutlined, LeftOutlined, RightOutlined } from '@ant-design/icons';
import { Button, Segmented, Tooltip, Typography } from 'antd';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

const NARROW_WIDTH = 800;
const SOURCE_MIN_WIDTH = 320;
const RESULT_MIN_WIDTH = 420;
const DIVIDER_WIDTH = 8;
const DEFAULT_SOURCE_RATIO = 44;
const MIN_SOURCE_RATIO = 28;
const MAX_SOURCE_RATIO = 62;

type Pane = 'source' | 'result';
export type DocumentReadingView = Pane | 'compare';

type ReaderOptions = {
  hasResult: boolean;
  showPaneTitles?: boolean;
  compact?: boolean;
  context?: ReactNode;
  actions?: ReactNode;
  labels?: Record<Pane, string>;
  view?: DocumentReadingView;
  onViewChange?: (view: DocumentReadingView) => void;
};

export function DocumentComparisonViewer({ original, result, originalTitle = '原文件', resultTitle = '解析结果', resultTabLabel = '解析结果', resultExtra, preferOriginal = false, reader }: {
  original: ReactNode; result: ReactNode; originalTitle?: string; resultTitle?: string; resultTabLabel?: string;
  resultExtra?: ReactNode; preferOriginal?: boolean; reader?: ReaderOptions;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [active, setActive] = useState<Pane>(preferOriginal ? 'source' : 'result');
  const [containerWidth, setContainerWidth] = useState(0);
  const compact = Boolean(reader?.compact);
  const defaultSourceRatio = compact ? 50 : DEFAULT_SOURCE_RATIO;
  const [sourceRatio, setSourceRatio] = useState(defaultSourceRatio);
  const [focusedPane, setFocusedPane] = useState<Pane>();
  const [dragging, setDragging] = useState(false);
  const [readingView, setReadingView] = useState<DocumentReadingView>(active);
  const view = reader?.view ?? readingView;
  const [openedOriginal, setOpenedOriginal] = useState(preferOriginal || reader?.hasResult === false);
  const showSource = Boolean(reader && (!reader.hasResult || view !== 'result'));
  const onViewChange = reader?.onViewChange;
  const singlePaneLayout = narrow && !compact;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;

    if (typeof ResizeObserver === 'undefined') {
      const query = window.matchMedia('(max-width: 900px)');
      const apply = () => setNarrow(query.matches);
      apply();
      query.addEventListener('change', apply);
      return () => query.removeEventListener('change', apply);
    }

    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? container.getBoundingClientRect().width;
      setContainerWidth(width);
      setNarrow(width <= NARROW_WIDTH);
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const ratioBounds = getRatioBounds(containerWidth, compact);
  useEffect(() => {
    if (!containerWidth || singlePaneLayout) return;
    setSourceRatio((current) => clamp(current, ratioBounds.min, ratioBounds.max));
  }, [containerWidth, singlePaneLayout, ratioBounds.max, ratioBounds.min]);

  useEffect(() => {
    if (narrow) setFocusedPane(undefined);
  }, [narrow]);

  useEffect(() => {
    if (showSource) setOpenedOriginal(true);
  }, [showSource]);

  useEffect(() => {
    if (singlePaneLayout && view === 'compare' && onViewChange) onViewChange('result');
  }, [singlePaneLayout, onViewChange, view]);

  const resizeAt = useCallback((clientX: number) => {
    const bounds = containerRef.current?.getBoundingClientRect();
    if (!bounds) return;
    const usableWidth = bounds.width - DIVIDER_WIDTH;
    if (usableWidth <= 0) return;
    const next = ((clientX - bounds.left) / usableWidth) * 100;
    const limits = getRatioBounds(bounds.width, compact);
    setSourceRatio(clamp(next, limits.min, limits.max));
  }, [compact]);

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    resizeAt(event.clientX);
  };

  const handleResizeKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Home') {
      event.preventDefault();
      setSourceRatio(clamp(defaultSourceRatio, ratioBounds.min, ratioBounds.max));
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const amount = event.shiftKey ? 8 : 3;
    setSourceRatio((current) => clamp(current + (event.key === 'ArrowLeft' ? -amount : amount), ratioBounds.min, ratioBounds.max));
  };

  const style = {
    '--knowledge-source-fr': `${sourceRatio}fr`,
    '--knowledge-result-fr': `${100 - sourceRatio}fr`,
  } as CSSProperties;
  const comparing = Boolean(reader?.hasResult && view === 'compare' && !singlePaneLayout);
  const singlePane = view === 'compare' ? (reader?.view ? 'result' : active) : view;
  const readerPane = reader?.hasResult ? singlePane : 'source';
  const soloPane = reader ? (comparing ? undefined : readerPane) : focusedPane;
  const rootClassName = [
    'knowledge-comparison',
    singlePaneLayout ? 'knowledge-comparison--narrow' : '',
    compact ? 'knowledge-comparison--compact' : '',
    soloPane ? `knowledge-comparison--solo-${soloPane}` : '',
    reader ? 'knowledge-comparison--reader' : '',
    dragging ? 'knowledge-comparison--dragging' : '',
  ].filter(Boolean).join(' ');
  const restoreAction = <Button size="small" type="text" onClick={() => setFocusedPane(undefined)}>恢复双栏</Button>;

  const comparison = <div ref={containerRef} className={rootClassName} style={style}>
    {!reader && <div className="knowledge-comparison-switch" hidden={!narrow}>
      <Segmented block value={active} onChange={(value) => setActive(value as Pane)} options={[{ value: 'source', label: '原文件', icon: <FileTextOutlined /> }, { value: 'result', label: resultTabLabel, icon: <FormOutlined /> }]} />
    </div>}
    <ComparisonPane
      id="knowledge-comparison-source"
      title={originalTitle}
      icon={<FileTextOutlined />}
      showTitle={reader?.showPaneTitles}
      hidden={narrow && !reader ? active !== 'source' : soloPane === 'result'}
      focusAction={narrow || reader ? undefined : focusedPane ? restoreAction : <Tooltip title="仅看原文件"><Button size="small" type="text" aria-label="仅看原文件" icon={<LeftOutlined />} onClick={() => setFocusedPane('source')} /></Tooltip>}
    >{(!reader || showSource || openedOriginal) && original}</ComparisonPane>
    <div
      className="knowledge-comparison-divider"
      hidden={singlePaneLayout || Boolean(soloPane)}
      role="separator"
      aria-label={reader ? `调整${originalTitle}与${resultTabLabel}的宽度` : '调整原文件与解析结果的宽度'}
      aria-orientation="vertical"
      aria-valuemin={Math.round(ratioBounds.min)}
      aria-valuemax={Math.round(ratioBounds.max)}
      aria-valuenow={Math.round(sourceRatio)}
      aria-valuetext={`${originalTitle} ${Math.round(sourceRatio)}%`}
      aria-controls="knowledge-comparison-source knowledge-comparison-result"
      tabIndex={0}
      onPointerDown={startResize}
      onPointerMove={(event) => { if (dragging) resizeAt(event.clientX); }}
      onPointerUp={(event) => { if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); setDragging(false); }}
      onPointerCancel={() => setDragging(false)}
      onLostPointerCapture={() => setDragging(false)}
      onDoubleClick={() => setSourceRatio(clamp(defaultSourceRatio, ratioBounds.min, ratioBounds.max))}
      onKeyDown={handleResizeKey}
    />
    <ComparisonPane
      id="knowledge-comparison-result"
      title={resultTitle}
      icon={<FormOutlined />}
      showTitle={reader?.showPaneTitles}
      extra={resultExtra}
      hidden={narrow && !reader ? active !== 'result' : soloPane === 'source'}
      focusAction={narrow || reader ? undefined : focusedPane ? restoreAction : <Tooltip title="仅看解析结果"><Button size="small" type="text" aria-label="仅看解析结果" icon={<RightOutlined />} onClick={() => setFocusedPane('result')} /></Tooltip>}
    >{result}</ComparisonPane>
  </div>;

  if (!reader) return comparison;
  const sourceOption = readingOption('source', originalTitle, reader.labels?.source);
  const resultOption = readingOption('result', resultTabLabel, reader.labels?.result);
  const compareOption = readingOption('compare', '双栏对照', <span className="knowledge-reader-split-icon" />);
  return <div className="knowledge-reader">
    {(reader.hasResult || reader.context || reader.actions) && <div className="knowledge-reader-toolbar">
      {reader.context && <span className="knowledge-reader-version knowledge-reader-context">{reader.context}</span>}
      {reader.hasResult && <Segmented<DocumentReadingView> size="small" className="knowledge-reader-modes" aria-label="阅读视图" value={comparing ? 'compare' : readerPane} options={[
        ...(preferOriginal ? [sourceOption, resultOption] : [resultOption, sourceOption]),
        ...(!singlePaneLayout ? [compareOption] : []),
      ]} onChange={(value) => {
        if (value !== 'compare') setActive(value);
        setReadingView(value);
        onViewChange?.(value);
      }} />}
      {reader.actions && <div className="knowledge-reader-tools">{reader.actions}</div>}
    </div>}
    {comparison}
  </div>;
}

function readingOption(value: DocumentReadingView, title: string, visual?: ReactNode) {
  return { value, title, label: visual == null ? title : <>
    <span aria-hidden="true">{visual}</span>
    <span className="knowledge-reader-mode-name">{title}</span>
  </> };
}

function ComparisonPane({ id, title, icon, showTitle = true, extra, focusAction, hidden, children }: {
  id?: string; title: string; icon: ReactNode; showTitle?: boolean; extra?: ReactNode;
  focusAction?: ReactNode; hidden?: boolean; children: ReactNode;
}) {
  return <section id={id} className="knowledge-comparison-pane" aria-label={showTitle ? undefined : title} hidden={hidden}>
    {(showTitle || extra || focusAction) && <header>
      {showTitle && <Typography.Text strong ellipsis={{ tooltip: title }}>{icon} {title}</Typography.Text>}
      <div className="knowledge-comparison-pane-actions">{extra}{focusAction}</div>
    </header>}
    <div className="knowledge-comparison-body">{children}</div>
  </section>;
}

function getRatioBounds(width: number, compact: boolean) {
  if (!width || compact) return { min: MIN_SOURCE_RATIO, max: MAX_SOURCE_RATIO };
  const usableWidth = Math.max(1, width - DIVIDER_WIDTH);
  return {
    min: Math.max(MIN_SOURCE_RATIO, (SOURCE_MIN_WIDTH / usableWidth) * 100),
    max: Math.min(MAX_SOURCE_RATIO, ((usableWidth - RESULT_MIN_WIDTH) / usableWidth) * 100),
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
