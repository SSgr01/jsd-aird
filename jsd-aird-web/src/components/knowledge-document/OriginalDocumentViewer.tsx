import { openPdf, renderWord } from '../file-preview/document-cache';
import { FileUnknownOutlined } from '@ant-design/icons';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Alert, Empty, Spin, Typography } from 'antd';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type * as XLSX from 'xlsx';

import type { SourceAnchor, SourceNode } from '@/services/knowledge';
import { normalizedAnchorContainsPoint, normalizedAnchorStyle } from './anchor-geometry';
import './knowledge-document.css';

export interface OriginalDocumentViewerProps { fileName: string; contentType: string; load: () => Promise<Blob>; contentUrl?: string; sourceNodes: SourceNode[]; fitWidth?: boolean; selectedSourceNodeKey?: string; onSourceSelect?: (sourceNodeKey: string) => void }

export function OriginalDocumentViewer(props: OriginalDocumentViewerProps) {
  const [blob, setBlob] = useState<Blob>(); const [loading, setLoading] = useState(true); const [error, setError] = useState<string>();
  const selected = props.sourceNodes.find((item) => item.sourceNodeKey === props.selectedSourceNodeKey);
  const name = props.fileName.toLowerCase(); const type = props.contentType.toLowerCase(); const pdfUrl = (type === 'application/pdf' || name.endsWith('.pdf')) ? props.contentUrl : undefined;
  useEffect(() => { if (pdfUrl) { setBlob(undefined); setLoading(false); setError(undefined); return; } let active = true; setLoading(true); setError(undefined); props.load().then((value) => { if (active) setBlob(value); }).catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : '原文件加载失败'); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [pdfUrl, props.fileName, props.load]);
  if (pdfUrl) return <PdfViewer source={pdfUrl} selected={selected?.sourceAnchor} sourceNodes={props.sourceNodes} onSourceSelect={props.onSourceSelect} />;
  if (loading) return <div className="knowledge-viewer-state"><Spin /><span>正在加载原文件</span></div>;
  if (error || !blob) return <div className="knowledge-viewer-state"><Alert type="error" showIcon message={error || '原文件不可读取'} /></div>;
  if (type === 'application/pdf' || name.endsWith('.pdf')) return <PdfViewer source={blob} selected={selected?.sourceAnchor} sourceNodes={props.sourceNodes} onSourceSelect={props.onSourceSelect} />;
  if (type.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|tiff?)$/.test(name)) return <ImageViewer blob={blob} selected={selected?.sourceAnchor} sourceNodes={props.sourceNodes} onSourceSelect={props.onSourceSelect} />;
  if (type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|flac|ogg|opus)$/.test(name)) return <AudioViewer blob={blob} selected={selected?.sourceAnchor} sourceNodes={props.sourceNodes} onSourceSelect={props.onSourceSelect} />;
  if (type.startsWith('video/') || /\.(mp4|m4v|mov|webm)$/.test(name)) return <VideoViewer blob={blob} />;
  if (/\.docx?$/.test(name)) return <DocxViewer blob={blob} fitWidth={props.fitWidth} selected={selected?.sourceAnchor} sourceNodes={props.sourceNodes} onSourceSelect={props.onSourceSelect} />;
  if (/\.(xlsx|xls|csv)$/.test(name)) return <WorkbookViewer blob={blob} csv={name.endsWith('.csv')} selected={selected?.sourceAnchor} sourceNodes={props.sourceNodes} onSourceSelect={props.onSourceSelect} />;
  if (type.startsWith('text/') || /\.(txt|md)$/.test(name)) return <TextViewer blob={blob} />;
  return <div className="knowledge-viewer-state"><Empty image={<FileUnknownOutlined style={{ fontSize: 36 }} />} description="此格式首期仅提供解析文本对照，请下载原文件查看完整格式" /></div>;
}

export function PdfViewer({ source, selected, sourceNodes, onSourceSelect, followPage, onPageChange, onPageCount, pageNumberOffset = 0 }: {
  source: Blob | string; selected?: SourceAnchor; sourceNodes: SourceNode[]; onSourceSelect?: (key: string) => void;
  followPage?: number; onPageChange?: (page: number) => void; onPageCount?: (count: number, source: Blob | string) => void;
  pageNumberOffset?: number;
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>(); const [error, setError] = useState<string>();
  const parent = useRef<HTMLDivElement>(null);
  const reportPageCount = useRef(onPageCount);
  reportPageCount.current = onPageCount;
  const tracksPage = followPage != null;
  const estimateHeight = 1080;
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [lastPageMeasurement, setLastPageMeasurement] = useState<{ pdf: PDFDocumentProxy; size: number }>();
  const lastPageSize = lastPageMeasurement && lastPageMeasurement.pdf === pdf ? lastPageMeasurement.size : estimateHeight;
  const paddingEnd = tracksPage ? Math.max(0, viewport.height - lastPageSize) : 0;
  const virtual = useVirtualizer({
    count: pdf?.numPages ?? 0,
    getScrollElement: () => parent.current,
    estimateSize: () => estimateHeight,
    overscan: 2,
    enabled: !tracksPage || (viewport.width > 0 && viewport.height > 0),
    paddingEnd,
  });
  const rows = virtual.getVirtualItems();
  useEffect(() => {
    let active = true;
    setPdf(undefined);
    setError(undefined);
    const task = openPdf(source);
    void task.promise.then(value => {
      if (!active) return;
      setPdf(value);
      reportPageCount.current?.(value.numPages, source);
    }).catch(() => {
      if (active) setError('PDF 预览加载失败，请刷新后重试或下载原文件查看');
    });
    return () => { active = false; void task.destroy(); };
  }, [source]);
  useEffect(() => { if (pdf && selected?.page && selected.page <= pdf.numPages) virtual.scrollToIndex(selected.page - 1, { align: 'start' }); }, [pdf, selected?.page, virtual]);
  const visiblePage = useRef(1);
  const anchoredPage = useRef<number>();
  const lastLayout = useRef<{ pdf: PDFDocumentProxy; width: number; height: number }>();
  useLayoutEffect(() => {
    const host = parent.current;
    if (!pdf || !host || !tracksPage) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = host;
      setViewport(previous => previous.width === width && previous.height === height ? previous : { width, height });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [pdf, tracksPage]);
  useLayoutEffect(() => {
    if (!pdf || !viewport.width || !viewport.height || !followPage || followPage > pdf.numPages) {
      lastLayout.current = undefined;
      anchoredPage.current = undefined;
      return;
    }
    const previous = lastLayout.current;
    const layoutChanged = !previous || previous.pdf !== pdf || previous.width !== viewport.width || previous.height !== viewport.height;
    lastLayout.current = { pdf, ...viewport };
    if (layoutChanged || visiblePage.current !== followPage) {
      visiblePage.current = followPage;
      anchoredPage.current = followPage;
      virtual.scrollToIndex(followPage - 1, { align: 'start' });
    }
  }, [pdf, followPage, viewport, virtual]);
  useLayoutEffect(() => {
    if (!pdf || !tracksPage || !viewport.width) return;
    const lastRow = rows.find(row => row.index === pdf.numPages - 1);
    if (lastRow && lastRow.size !== lastPageSize) setLastPageMeasurement({ pdf, size: lastRow.size });
  }, [pdf, tracksPage, rows, lastPageSize, viewport.width]);
  useLayoutEffect(() => {
    const host = parent.current;
    const page = anchoredPage.current;
    if (!host || !host.clientWidth || page == null || !pdf) return;
    // Page sizes arrive asynchronously. Keep the requested page anchored as
    // the virtualizer replaces estimated heights, including after a hidden pane opens.
    const offset = virtual.getOffsetForIndex(page - 1, 'start')?.[0];
    if (offset != null && Math.abs(host.scrollTop - offset) > 1) {
      virtual.scrollToIndex(page - 1, { align: 'start' });
    }
  }, [pdf, rows, paddingEnd, viewport, followPage, virtual]);
  const beginManualScroll = () => { anchoredPage.current = undefined; };
  if (error) return <div className="knowledge-viewer-state"><Alert type="error" showIcon message={error} /></div>;
  if (!pdf) return <div className="knowledge-viewer-state"><Spin /></div>;
  return <div className="knowledge-pdf-pages" ref={parent} style={{ overflowAnchor: 'none' }}
    onWheel={beginManualScroll} onTouchStart={beginManualScroll} onPointerDown={beginManualScroll} onKeyDown={beginManualScroll}
    onScroll={onPageChange && (event => {
    const width = event.currentTarget.clientWidth;
    if (!width || anchoredPage.current != null || (tracksPage && viewport.width !== width)) return;
    const row = virtual.getVirtualItemForOffset(event.currentTarget.scrollTop + 20);
    if (row && row.index + 1 !== visiblePage.current) {
      visiblePage.current = row.index + 1;
      onPageChange(visiblePage.current);
    }
  })}><div className="knowledge-pdf-virtual-canvas" style={{ height: virtual.getTotalSize() }}>{rows.map((row) => { const pageNo = row.index + 1; return <div className="knowledge-pdf-page-slot" data-index={row.index} key={row.key} ref={virtual.measureElement} style={{ transform: `translateY(${row.start}px)` }}><PdfPage pdf={pdf} pageNo={pageNo} displayPageNo={pageNo + pageNumberOffset} highlight={selected?.page === pageNo ? selected : undefined} onClick={(x, y) => { const node = sourceNodes.find((item) => item.sourceAnchor.page === pageNo && anchorContainsPoint(item.sourceAnchor, x, y)) || sourceNodes.find((item) => item.sourceAnchor.page === pageNo); if (node) onSourceSelect?.(node.sourceNodeKey); }} /></div>; })}</div></div>;
}

function PdfPage({ pdf, pageNo, displayPageNo, highlight, onClick }: { pdf: PDFDocumentProxy; pageNo: number; displayPageNo: number; highlight?: SourceAnchor; onClick: (x: number, y: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null); const [page, setPage] = useState<PDFPageProxy>();
  useEffect(() => { let active = true; void pdf.getPage(pageNo).then((value) => { if (active) setPage(value); }); return () => { active = false; }; }, [pageNo, pdf]);
  useEffect(() => { if (!page || !canvas.current) return; const viewport = page.getViewport({ scale: 1.25 }); const ratio = window.devicePixelRatio || 1; const context = canvas.current.getContext('2d'); if (!context) return; canvas.current.width = viewport.width * ratio; canvas.current.height = viewport.height * ratio; canvas.current.style.width = `${viewport.width}px`; canvas.current.style.height = `${viewport.height}px`; const renderTask = page.render({ canvas: canvas.current, canvasContext: context, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] }); void renderTask.promise.catch(() => undefined); return () => renderTask.cancel(); }, [page]);
  return <figure id={`knowledge-pdf-page-${pageNo}`} className={`knowledge-pdf-page${highlight ? ' is-selected' : ''}`} data-page-number={displayPageNo}><div className="knowledge-pdf-canvas-frame" onClick={(event) => { const target = canvas.current; if (!target) return; const rect = target.getBoundingClientRect(); onClick((event.clientX - rect.left) / Math.max(rect.width, 1), (event.clientY - rect.top) / Math.max(rect.height, 1)); }}><canvas ref={canvas} />{highlight?.kind === 'page_region' && <AnchorOverlay anchor={highlight} />}</div><figcaption>第 {displayPageNo} 页</figcaption></figure>;
}

function AnchorOverlay({ anchor }: { anchor: SourceAnchor }) { const style = normalizedAnchorStyle(anchor); return style ? <span className="knowledge-source-highlight" style={style} /> : null; }

function ImageViewer({ blob, selected, sourceNodes, onSourceSelect }: { blob: Blob; selected?: SourceAnchor; sourceNodes: SourceNode[]; onSourceSelect?: (key: string) => void }) { const [url, setUrl] = useState(''); useEffect(() => { const value = URL.createObjectURL(blob); setUrl(value); return () => URL.revokeObjectURL(value); }, [blob]); return <div className="knowledge-image-stage"><div className="knowledge-image-frame" onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); const x = (event.clientX - rect.left) / Math.max(rect.width, 1); const y = (event.clientY - rect.top) / Math.max(rect.height, 1); const source = sourceNodes.find((node) => anchorContainsPoint(node.sourceAnchor, x, y)) || sourceNodes[0]; if (source) onSourceSelect?.(source.sourceNodeKey); }}><img src={url} alt="原图" />{selected?.kind === 'page_region' && <AnchorOverlay anchor={selected} />}</div></div>; }

function AudioViewer({ blob, selected, sourceNodes, onSourceSelect }: { blob: Blob; selected?: SourceAnchor; sourceNodes: SourceNode[]; onSourceSelect?: (key: string) => void }) { const [url, setUrl] = useState(''); const audio = useRef<HTMLAudioElement>(null); useEffect(() => { const value = URL.createObjectURL(blob); setUrl(value); return () => URL.revokeObjectURL(value); }, [blob]); useEffect(() => { if (audio.current && selected?.startMs !== undefined) { audio.current.currentTime = selected.startMs / 1000; } }, [selected]); return <div className="knowledge-audio-viewer"><Typography.Title level={4}>原始音频</Typography.Title><audio ref={audio} src={url} controls onSeeked={(event) => { const milliseconds = event.currentTarget.currentTime * 1000; const source = sourceNodes.find((node) => node.sourceAnchor.kind === 'time_range' && (node.sourceAnchor.startMs || 0) <= milliseconds && (node.sourceAnchor.endMs ?? Number.MAX_SAFE_INTEGER) >= milliseconds); if (source) onSourceSelect?.(source.sourceNodeKey); }} /><Typography.Text type="secondary">选择右侧转写段落可定位到对应时间。</Typography.Text></div>; }

function DocxViewer({ blob, fitWidth = false, selected, sourceNodes, onSourceSelect }: { blob: Blob; fitWidth?: boolean; selected?: SourceAnchor; sourceNodes: SourceNode[]; onSourceSelect?: (key: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [previewError, setPreviewError] = useState(false);

  useEffect(() => {
    const target = host.current;
    if (!target) return undefined;
    let active = true;
    target.replaceChildren();
    setPreviewError(false);
    void renderWord(blob, target, target, {
        breakPages: true,
        ignoreWidth: fitWidth,
        ignoreHeight: fitWidth,
        renderHeaders: true,
        renderFooters: true,
        renderFootnotes: true,
        renderEndnotes: true,
        useBase64URL: true,
      })
      .catch(() => {
        if (active) setPreviewError(true);
      });
    return () => { active = false; };
  }, [blob, fitWidth]);

  useEffect(() => {
    if (!host.current || !selected?.paragraphId || previewError) return;
    const index = Number(selected.paragraphId.replace(/\D/g, ''));
    host.current.querySelectorAll('p')[index]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [previewError, selected]);

  if (previewError) {
    return <Alert
      type="warning"
      showIcon
      message="原文件无法预览"
      description="文件可能已损坏或内容与扩展名不符；仍可下载原文件核对。"
    />;
  }

  return <div className="knowledge-docx-viewer" ref={host} onClick={(event) => {
    const paragraph = (event.target as HTMLElement).closest('p');
    if (!paragraph || !host.current) return;
    const index = [...host.current.querySelectorAll('p')].indexOf(paragraph);
    const node = sourceNodes.find((item) => item.sourceAnchor.paragraphId === `p-${index}`);
    if (node) onSourceSelect?.(node.sourceNodeKey);
  }} />;
}

type XlsxModule = typeof XLSX;

function WorkbookViewer({ blob, csv, selected, sourceNodes, onSourceSelect }: { blob: Blob; csv: boolean; selected?: SourceAnchor; sourceNodes: SourceNode[]; onSourceSelect?: (key: string) => void }) {
  const [xlsx, setXlsx] = useState<XlsxModule>();
  const [workbook, setWorkbook] = useState<XLSX.WorkBook>();
  const [sheetName, setSheetName] = useState('');
  useEffect(() => {
    const input = csv ? blob.text() : blob.arrayBuffer();
    void Promise.all([input, import('xlsx')]).then(([data, module]) => {
      const book = module.read(data, { type: typeof data === 'string' ? 'string' : 'array' });
      setXlsx(module);
      setWorkbook(book);
      setSheetName(selected?.sheetName && book.SheetNames.includes(selected.sheetName) ? selected.sheetName : book.SheetNames[0] || '');
    });
  }, [blob, csv]);
  useEffect(() => { if (selected?.sheetName) setSheetName(selected.sheetName); }, [selected]); const sheet = workbook?.Sheets[sheetName]; const range = sheet?.['!ref'] && xlsx ? xlsx.utils.decode_range(sheet['!ref']) : undefined; const rows = range ? range.e.r + 1 : 0; const columns = range ? Math.min(100, range.e.c + 1) : 0; const parent = useRef<HTMLDivElement>(null); const virtual = useVirtualizer({ count: rows, getScrollElement: () => parent.current, estimateSize: () => 32, overscan: 12 }); useEffect(() => { if (selected?.range && xlsx) virtual.scrollToIndex(xlsx.utils.decode_range(selected.range).s.r, { align: 'center' }); }, [selected, virtual, xlsx]); if (!sheet || !xlsx) return <div className="knowledge-viewer-state"><Spin /></div>; return <div className="knowledge-workbook"><div className="knowledge-sheet-tabs">{workbook?.SheetNames.map((name) => <button className={name === sheetName ? 'is-active' : ''} key={name} onClick={() => setSheetName(name)}>{name}</button>)}</div><div className="knowledge-sheet-grid" ref={parent}><div style={{ height: virtual.getTotalSize(), position: 'relative', minWidth: columns * 132 }}>{virtual.getVirtualItems().map((row) => <div className="knowledge-sheet-row" key={row.key} style={{ transform: `translateY(${row.start}px)`, position: 'absolute', top: 0, left: 0, height: row.size }}><span className="knowledge-sheet-row-number">{row.index + 1}</span>{Array.from({ length: columns }, (_, column) => { const address = xlsx.utils.encode_cell({ r: row.index, c: column }); const value = workbookCellText(sheet, address); const active = selected?.sheetName === sheetName && selected.range ? anchorContainsCell(selected.range, row.index, column, xlsx) : false; return <button key={column} className={active ? 'is-selected' : ''} onClick={() => { const source = sourceNodes.find((item) => item.sourceAnchor.sheetName === sheetName && item.sourceAnchor.range && anchorContainsCell(item.sourceAnchor.range, row.index, column, xlsx)); if (source) onSourceSelect?.(source.sourceNodeKey); }}>{value}</button>; })}</div>)}</div></div></div>; }

function workbookCellText(sheet: XLSX.WorkSheet, address: string) { const value: unknown = sheet[address]; if (!value || typeof value !== 'object') return ''; const cell = value as Record<string, unknown>; const display = cell.w ?? cell.v; return typeof display === 'string' || typeof display === 'number' || typeof display === 'boolean' ? String(display) : ''; }

function anchorContainsCell(range: string, row: number, column: number, xlsx: XlsxModule) { try { const decoded = xlsx.utils.decode_range(range); return row >= decoded.s.r && row <= decoded.e.r && column >= decoded.s.c && column <= decoded.e.c; } catch { return false; } }

function anchorContainsPoint(anchor: SourceAnchor, x: number, y: number) { return normalizedAnchorContainsPoint(anchor, x, y); }

function TextViewer({ blob }: { blob: Blob }) { const [text, setText] = useState(''); useEffect(() => { void blob.text().then(setText); }, [blob]); return <pre className="knowledge-text-viewer">{text}</pre>; }

function VideoViewer({ blob }: { blob: Blob }) { const [url, setUrl] = useState(''); const [error, setError] = useState(false); useEffect(() => { const value = URL.createObjectURL(blob); setUrl(value); setError(false); return () => URL.revokeObjectURL(value); }, [blob]); return <div className="knowledge-video-viewer">{error ? <Alert type="warning" showIcon message="浏览器无法播放此视频编码，可下载原文件查看。" /> : <video controls preload="metadata" src={url} style={{ maxWidth: '100%', maxHeight: '65vh' }} onError={() => setError(true)}>当前浏览器不支持视频播放</video>}</div>; }
