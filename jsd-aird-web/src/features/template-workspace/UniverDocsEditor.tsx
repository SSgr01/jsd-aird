import '@/compat/browser';
import { observeEditorSize } from './observe-editor-size';
import { markPerformance } from '@/services/performance/metrics';
import { editorReady } from './workspace-loading';
import { editorTheme } from './editor-theme';
import {
  createUniver,
  CanceledError,
  ICommandService,
  IUniverInstanceService,
  type DocumentDataModel,
  DocumentFlavor,
  LocaleType,
  mergeLocales,
  type FUniver,
  type IDocumentData,
} from '@univerjs/presets';
import { IPermissionService } from '@univerjs/core';
import { DocSelectionManagerService } from '@univerjs/docs';
import {
  DocBackScrollRenderController,
  IRenderManagerService,
  UniverDocsCorePreset,
  unmount,
} from '@univerjs/preset-docs-core';
import UniverPresetDocsCoreZhCN from '@univerjs/preset-docs-core/locales/zh-CN';
import { forwardRef, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { WorkspaceFullscreenContext } from '@/components/workspace/workspace-fullscreen';

import { generateUUID } from '@/utils/uuid';

import '@univerjs/preset-docs-core/lib/index.css';

import type {
  BindingRole,
  DocumentStructureNode,
  EditorHandle,
  TemplateBinding,
} from './types';
import { upgradeLegacyDocxTextRunEnds } from './word-snapshot-compatibility';
import { docsFeatureLocale, docsFeaturePlugins, docsFeaturePresets } from './docs-features';
import { EditorChanges, isPersistentMutation } from './editor-changes';

import { attachImageOcrLabels, type ImageOcrResult } from './image-ocr-labels';

interface Props {
  imageOcr?: ImageOcrResult[];
  snapshot: Record<string, unknown>;
  editable: boolean;
  onDirty: () => void;
  onEditorValue?: (binding: TemplateBinding, value: unknown) => void;
  bindings?: TemplateBinding[];
}

// Univer 1.2 keeps document layout caches keyed by unit ID. Finish retiring
// an old runtime before reopening the same snapshot in another instance.
let pendingRuntimeDisposal: Promise<void> = Promise.resolve();

export const UniverDocsEditor = forwardRef<EditorHandle, Props>(function UniverDocsEditor(
  {
    snapshot,
    imageOcr,
    editable,
    onDirty,
    onEditorValue = () => undefined,
    bindings = [],
  },
  ref,
) {
  const normalizedSnapshot = useMemo(() => normalizeDocumentSnapshot(snapshot), [snapshot]);
  const toggleFullscreen = useContext(WorkspaceFullscreenContext);
  const toggleFullscreenRef = useRef(toggleFullscreen);
  toggleFullscreenRef.current = toggleFullscreen;
  const imageOcrRef = useRef(imageOcr);
  imageOcrRef.current = imageOcr;
  const [initializationError, setInitializationError] = useState<Error>();
  const containerRef = useRef<HTMLDivElement>(null);
  const univerRef = useRef<ReturnType<typeof createUniver>['univer']>();
  const apiRef = useRef<FUniver>();
  const changesRef = useRef<EditorChanges>();
  const contentRevisionRef = useRef(0);
  const rawSnapshotRef = useRef<() => IDocumentData | undefined>(() => undefined);
  const sourceSnapshotRef = useRef(normalizedSnapshot as unknown as Record<string, unknown>);
  const modeSnapshotRef = useRef<{ source: IDocumentData; value: IDocumentData; revision: number }>();
  const bindingsRef = useRef(bindings);
  const callbacksRef = useRef({ onDirty, onEditorValue });
  const bodySelectionRef = useRef(false);
  const editableRef = useRef(editable);
  editableRef.current = editable;
  sourceSnapshotRef.current = normalizedSnapshot as unknown as Record<string, unknown>;
  bindingsRef.current = bindings;
  callbacksRef.current = { onDirty, onEditorValue };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    markPerformance('editor-init-start');
    const host = document.createElement('div');
    host.className = 'univer-editor-host';
    host.setAttribute('aria-busy', 'true');
    host.setAttribute('data-loading-label', '初始化内容…');
    container.replaceChildren(host);
    bodySelectionRef.current = false;
    const trackBodySelection = (event: Event) => {
      if (event.isTrusted && event.target instanceof HTMLCanvasElement) bodySelectionRef.current = true;
    };
    host.addEventListener('pointerdown', trackBodySelection, true);
    host.addEventListener('mousedown', trackBodySelection, true);
    let cancelled = false;
    let animationFrame = 0;
    let initialSelectionTimer = 0;
    let initialized = false;
    let stopObservingSize: (() => void) | undefined;
    let stopImageOcr: (() => void) | undefined;
    let commandSubscription: { dispose(): void } | undefined;
    let fullscreenSubscription: { dispose(): void } | undefined;
    let ownedUniver: ReturnType<typeof createUniver>['univer'] | undefined;
    let ownedApi: FUniver | undefined;
    const preventReadOnlyInput = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const preventReadOnlyKey = (event: KeyboardEvent) => {
      const printable = !event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1;
      const editingKey = printable || event.key === 'Backspace' || event.key === 'Delete' || event.key === 'Enter';
      const pasteOrCut = (event.ctrlKey || event.metaKey) && ['v', 'x'].includes(event.key.toLowerCase());
      if (editingKey || pasteOrCut) preventReadOnlyInput(event);
    };
    if (!editable) {
      host.addEventListener('beforeinput', preventReadOnlyInput, true);
      host.addEventListener('paste', preventReadOnlyInput, true);
      host.addEventListener('drop', preventReadOnlyInput, true);
      host.addEventListener('keydown', preventReadOnlyKey, true);
    }

    const initialize = () => {
      if (cancelled || initialized) return;
      const { width, height } = container.getBoundingClientRect();
      if (width < 320 || height < 240) {
        if (!animationFrame) animationFrame = window.requestAnimationFrame(() => {
          animationFrame = 0;
          initialize();
        });
        return;
      }
      try {
        const { univer, univerAPI } = createUniver({
          theme: editorTheme,
          locale: LocaleType.ZH_CN,
          locales: {
            [LocaleType.ZH_CN]: mergeLocales(UniverPresetDocsCoreZhCN as Record<string, unknown>, docsFeatureLocale),
          },
          presets: [
            UniverDocsCorePreset({
              container: host,
              // Docs Core already supplies the common formatting operations needed by
              // template authors: font family/size, bold/italic/underline, text and
              // highlight colour, paragraph alignment, lists and tables.
              toolbar: editable,
              ribbonType: editable ? 'classic' : 'collapsed',
              header: true,
              footer: true,
              // The workspace supplies structure navigation. Univer 1.2's
              // floating outline can read retired page transforms on reopen.
              toc: false,
            }),
            ...docsFeaturePresets(),
          ],
          plugins: docsFeaturePlugins,
        });
        ownedUniver = univer;
        ownedApi = univerAPI;
        univerRef.current = univer;
        apiRef.current = univerAPI;
        const restored = modeSnapshotRef.current?.source === normalizedSnapshot ? modeSnapshotRef.current : undefined;
        const initialSnapshot = restored?.value ?? normalizedSnapshot;
        const document = univerAPI.createDocument(withDrawingResource(initialSnapshot));
        stopImageOcr = attachImageOcrLabels(container,
          () => univer.__getInjector().get(IRenderManagerService).getRenderUnitById(document.getId())?.scene,
          () => imageOcrRef.current);
        stopObservingSize = observeEditorSize(container, () => {
          if (!cancelled) univer.__getInjector().get(IRenderManagerService).getRenderUnitById(document.getId())?.engine.resize();
        });
        const model = univer.__getInjector().get(IUniverInstanceService).getUnit<DocumentDataModel>(document.getId());
        rawSnapshotRef.current = () => model?.getSnapshot();
        contentRevisionRef.current = restored?.revision ?? 0;
        const changes = new EditorChanges(() => callbacksRef.current.onDirty(), () => { contentRevisionRef.current += 1; });
        changesRef.current = changes;
        const bindingValues = new Map<string, unknown>();
        const initialModel = model?.getSnapshot();
        for (const binding of bindingsRef.current) bindingValues.set(binding.bindingId, locateMarker(initialModel, binding.markerId)?.value);
        if (!editable) {
          univer.__getInjector().get(IPermissionService).setShowComponents(false);
          void document.getPermission().setReadOnly();
        }
        // Docs disables paragraph commands until it has an active text range.
        // Put the editable surface at a valid caret position so alignment and
        // other paragraph commands work immediately after the document opens.
        // The first call can happen before the document skeleton has rendered,
        // so repeat it after the first layout pass.
        if (editable) {
          const body = (restored?.value ?? normalizedSnapshot).body as { dataStream?: unknown } | undefined;
          const dataStream = typeof body?.dataStream === 'string' ? body.dataStream : '';
          const initialOffset = Math.max(0, dataStream.length - 2);
          const focusDocument = () => {
            document.setSelection(initialOffset, initialOffset);
            // The Docs toolbar derives its enabled state from the canvas text
            // selection event. Re-emit the same first-page click that a user
            // would make, because setting a facade range alone does not refresh
            // that toolbar state in the current Univer release.
            const canvas = host.querySelector('canvas');
            if (!canvas) return;
            const rect = canvas.getBoundingClientRect();
            const clientX = rect.left + Math.min(250, Math.max(24, rect.width / 2));
            const clientY = rect.top + Math.min(180, Math.max(24, rect.height / 2));
            for (const [type, buttons] of [
              ['pointerdown', 1],
              ['mousedown', 1],
              ['pointerup', 0],
              ['mouseup', 0],
              ['click', 0],
            ] as const) {
              canvas.dispatchEvent(new MouseEvent(type, {
                bubbles: true,
                button: 0,
                buttons,
                clientX,
                clientY,
              }));
            }
          };
          focusDocument();
          initialSelectionTimer = window.setTimeout(() => {
            focusDocument();
          }, 800);
        }
        initialized = true;
        window.requestAnimationFrame(() => { if (!cancelled) { host.removeAttribute('aria-busy'); editorReady(); } });
        fullscreenSubscription = univer.__getInjector().get(ICommandService).beforeCommandExecuted((commandInfo) => {
          if (commandInfo.id !== 'base-ui.operation.toggle-fullscreen' || !toggleFullscreenRef.current) return;
          toggleFullscreenRef.current();
          throw new CanceledError();
        });
        commandSubscription = univer.__getInjector().get(ICommandService).onCommandExecuted((commandInfo, options) => {
          const commandParams = commandInfo.params as { unitId?: string } | undefined;
          if (commandParams?.unitId && commandParams.unitId !== document.getId()) return;
          if (cancelled || !editable || !isPersistentMutation(commandInfo, options)) return;
          changes.change();
          changes.synchronize('bindings', () => {
            const raw = model?.getSnapshot();
            for (const binding of bindingsRef.current) {
              if (binding.syncDirection === 'DATA_TO_EDITOR') continue;
              const value = locateMarker(raw, binding.markerId)?.value;
              if (!Object.is(value, bindingValues.get(binding.bindingId))) {
                bindingValues.set(binding.bindingId, value);
                callbacksRef.current.onEditorValue(binding, value);
              }
            }
          });
        });
      } catch (error) {
        host.removeAttribute('aria-busy');
        setInitializationError(error instanceof Error ? error : new Error('Word 文档编辑器初始化失败'));
      }
    };
    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(initialize);
    void pendingRuntimeDisposal.then(() => {
      if (cancelled) return;
      resizeObserver?.observe(container);
      initialize();
    });

    return () => {
      cancelled = true;
      stopObservingSize?.();
      stopImageOcr?.();
      // An explicit edit/preview mode change must retain the current document.
      // Save acknowledgements intentionally leave the original snapshot prop stable.
      if (editableRef.current !== editable && sourceSnapshotRef.current === (normalizedSnapshot as unknown) && ownedApi?.getActiveDocument()) {
        modeSnapshotRef.current = { source: normalizedSnapshot, value: ownedApi.getActiveDocument()!.save(), revision: contentRevisionRef.current };
      } else modeSnapshotRef.current = undefined;
      window.cancelAnimationFrame(animationFrame);
      window.clearTimeout(initialSelectionTimer);
      resizeObserver?.disconnect();
      commandSubscription?.dispose();
      fullscreenSubscription?.dispose();
      changesRef.current?.dispose();
      changesRef.current = undefined;
      rawSnapshotRef.current = () => undefined;
      host.removeEventListener('beforeinput', preventReadOnlyInput, true);
      host.removeEventListener('paste', preventReadOnlyInput, true);
      host.removeEventListener('drop', preventReadOnlyInput, true);
      host.removeEventListener('keydown', preventReadOnlyKey, true);
      host.removeEventListener('pointerdown', trackBodySelection, true);
      host.removeEventListener('mousedown', trackBodySelection, true);
      if (apiRef.current === ownedApi) apiRef.current = undefined;
      if (univerRef.current === ownedUniver) univerRef.current = undefined;
      if (host.parentNode) host.parentNode.removeChild(host);
      pendingRuntimeDisposal = pendingRuntimeDisposal.then(() => new Promise<void>((resolve) => {
        window.setTimeout(() => {
          // Stop React observers before releasing their page transforms.
          unmount(host);
          ownedUniver?.dispose();
          resolve();
        }, 0);
      }));
    };
  }, [normalizedSnapshot, editable]);

  useImperativeHandle(
    ref,
    () => ({
      flushChanges() { changesRef.current?.flush(); },
      getContentRevision() { return contentRevisionRef.current; },
      getSnapshot() {
        changesRef.current?.flush();
        const document = apiRef.current?.getActiveDocument();
        return preserveWordSnapshotMetadata(
          (document?.save() ?? sourceSnapshotRef.current) as Record<string, unknown>,
          sourceSnapshotRef.current,
        );
      },
      getDocumentSelection() {
        const range = univerRef.current?.__getInjector().get(DocSelectionManagerService).getActiveTextRange();
        const stream = rawSnapshotRef.current()?.body?.dataStream;
        if (!range || !stream || range.endOffset <= range.startOffset) return undefined;
        return { start: range.startOffset, end: range.endOffset,
          quote: stream.slice(range.startOffset, range.endOffset) };
      },
      focusDocumentRange(start, end) {
        const document = apiRef.current?.getActiveDocument();
        if (!document) return;
        const renderManager = univerRef.current?.__getInjector().get(IRenderManagerService);
        document.setSelection(start, end);
        renderManager?.getRenderUnitById(document.getId())
          ?.with(DocBackScrollRenderController)?.scrollToRange({ startOffset: start, endOffset: end, collapsed: false });
      },
      readBinding(binding) {
        return locateMarker(rawSnapshotRef.current(), binding.markerId)?.value;
      },
      async writeBinding(binding, value) {
        const document = apiRef.current?.getActiveDocument();
        const marker = locateMarker(rawSnapshotRef.current(), binding.markerId);
        if (document && marker && binding.markerId) {
          await apiRef.current?.executeCommand('doc.command.insert-custom-range', {
            unitId: document.getId(),
            rangeId: binding.markerId,
            text: toEditorText(value),
            wholeEntity: false,
            textRanges: [{ startOffset: marker.start, endOffset: marker.end }],
            properties: {
              source: 'JSD_MAPPING',
              dataPath: binding.dataPath,
              fieldCode: binding.fieldCode,
              role: binding.role,
            },
          });
        }
      },
      focusBinding(binding) {
        const document = apiRef.current?.getActiveDocument();
        const marker = locateMarker(rawSnapshotRef.current(), binding.markerId);
        if (document && marker) {
          document.setSelection(marker.start, marker.end);
        }
      },
      focusNode(node: DocumentStructureNode) {
        const selectNode = () => {
          const document = apiRef.current?.getActiveDocument();
          if (!document) return;
          const currentSnapshot = rawSnapshotRef.current();
          const locator = node.editorLocator;
          let start = locator?.startOffset;
          let end = locator?.endOffset;
          if (!Number.isFinite(start) || !Number.isFinite(end)) {
            const text = node.text || node.title || '';
            const found = text ? currentSnapshot?.body?.dataStream?.indexOf(text) ?? -1 : -1;
            if (found < 0) return;
            start = found;
            end = found + text.length - 1;
          }
          const renderManager = univerRef.current?.__getInjector().get(IRenderManagerService);
          const render = renderManager?.getRenderUnitById(document.getId());
          document.setSelection(start as number, (end as number) + 1);
          render?.with(DocBackScrollRenderController)?.scrollToRange({
            startOffset: start as number,
            endOffset: (end as number) + 1,
            collapsed: start === end,
          });
        };
        selectNode();
        window.setTimeout(selectNode, 100);
      },
      async insertWordControl(role: BindingRole, fieldCode: string, dataPath: string) {
        const document = apiRef.current?.getActiveDocument();
        if (!document) throw new Error('Word 编辑器尚未就绪');
        if (!bodySelectionRef.current) throw new Error('请先在 Word 正文中选择插入位置');
        const markerId = generateUUID();
        const placeholder = role === 'REPEAT_REGION' ? '重复内容' : role === 'CONDITIONAL' ? '条件内容' : '请输入值';
        const inserted = await apiRef.current?.executeCommand('doc.command.insert-custom-range', {
          unitId: document.getId(),
          rangeId: markerId,
          text: placeholder,
          wholeEntity: false,
          properties: { source: 'JSD_MAPPING', dataPath, fieldCode, role },
        });
        if (!inserted) throw new Error('字段插入失败，请重新选择正文位置后再试');
        changesRef.current?.flush();
        return {
          markerId,
          locatorType:
            role === 'REPEAT_REGION' ? 'REPEATING_CONTENT_CONTROL' : 'CONTENT_CONTROL_TAG',
          locator: { markerId, tag: fieldCode, dataPath, role },
        };
      },
    }),
    [normalizedSnapshot, editable],
  );

  if (initializationError) throw initializationError;
  return <div ref={containerRef} className="univer-editor-surface univer-docs-surface" aria-label="Word 模板编辑器" />;
});

function toEditorText(value: unknown) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function withDrawingResource(snapshot: IDocumentData): IDocumentData {
  const name = 'DOC_DRAWING_PLUGIN';
  const resources = snapshot.resources ?? [];
  if (!snapshot.drawings || !Object.keys(snapshot.drawings).length || resources.some(resource => resource.name === name)) {
    return snapshot;
  }
  // Imported snapshots carry the drawings directly. The Univer drawing plugin
  // registers scene objects through its resource loader on the initial open.
  const order = snapshot.drawingsOrder ?? Object.keys(snapshot.drawings);
  return { ...snapshot, resources: [...resources, { name, data: JSON.stringify({ data: snapshot.drawings, order }) }] };
}

function normalizeDocumentSnapshot(snapshot: Record<string, unknown>) {
  const result = structuredClone(snapshot) as unknown as IDocumentData;
  upgradeLegacyDocxTextRunEnds(result as unknown as Record<string, unknown>);
  // Univer's segment-aware document commands expect these collections to be
  // present even when the imported DOCX has no headers or footers. Keep them
  // empty for the body-only case so native tables, lists and styles can use
  // the normal body path safely.
  if (result.headers == null) result.headers = {};
  if (result.footers == null) result.footers = {};
  const style = result.documentStyle && typeof result.documentStyle === 'object'
    ? result.documentStyle
    : {};
  result.documentStyle = {
    ...style,
    documentFlavor: DocumentFlavor.MODERN,
    pageSize: style.pageSize && typeof style.pageSize === 'object'
      ? style.pageSize
      : { width: 595, height: 842 },
    marginTop: style.marginTop ?? 72,
    marginRight: style.marginRight ?? 72,
    marginBottom: style.marginBottom ?? 72,
    marginLeft: style.marginLeft ?? 72,
  };
  normalizeDocumentTextStyles(result as unknown as Record<string, unknown>);
  normalizeLegacyDocumentTableMerges(result as unknown as Record<string, unknown>);
  normalizeDocumentTableBorders(result as unknown as Record<string, unknown>);
  return result;
}

function normalizeLegacyDocumentTableMerges(snapshot: Record<string, unknown>) {
  if (!isRecord(snapshot.wordImport) || snapshot.wordImport.parserVersion !== 'docx-univer-v6') return;
  if (!isRecord(snapshot.tableSource)) return;
  for (const table of Object.values(snapshot.tableSource)) {
    if (!isRecord(table) || !Array.isArray(table.tableRows)) continue;
    const roots = new Map<number, { cell: Record<string, unknown>; alreadyMerged: boolean }>();
    for (const row of table.tableRows) {
      if (!isRecord(row) || !Array.isArray(row.tableCells)) continue;
      row.tableCells.forEach((cell, column) => {
        if (!isRecord(cell)) return;
        if (cell.rowSpan === 0 && cell.columnSpan === 0 && isRecord(cell.size)) {
          const root = roots.get(column);
          if (root && !root.alreadyMerged) root.cell.rowSpan = Number(root.cell.rowSpan ?? 1) + 1;
          return;
        }
        roots.delete(column);
        if (Number(cell.columnSpan ?? 1) === 1) {
          roots.set(column, { cell, alreadyMerged: Number(cell.rowSpan ?? 1) > 1 });
        }
      });
    }
  }
}

function normalizeDocumentTextStyles(snapshot: Record<string, unknown>) {
  const body = snapshot.body;
  if (!isRecord(body)) return;
  const textRuns = body.textRuns;
  if (Array.isArray(textRuns)) {
    for (const run of textRuns) {
      if (!isRecord(run) || !isRecord(run.ts)) continue;
      if (run.ts.ff == null) run.ts.ff = '宋体';
      if (run.ts.fs == null) run.ts.fs = 14;
    }
  }
  const paragraphs = body.paragraphs;
  if (!Array.isArray(paragraphs)) return;
  for (const paragraph of paragraphs) {
    if (!isRecord(paragraph) || !isRecord(paragraph.paragraphStyle)) continue;
    const textStyle = paragraph.paragraphStyle.textStyle;
    if (!isRecord(textStyle)) continue;
    if (textStyle.ff == null) textStyle.ff = '宋体';
    if (textStyle.fs == null) textStyle.fs = 14;
  }
}

function normalizeDocumentTableBorders(snapshot: Record<string, unknown>) {
  const tableSource = snapshot.tableSource;
  if (!isRecord(tableSource)) return;
  for (const table of Object.values(tableSource)) {
    if (!isRecord(table) || !Array.isArray(table.tableRows)) continue;
    for (const row of table.tableRows) {
      if (!isRecord(row) || !Array.isArray(row.tableCells)) continue;
      for (const cell of row.tableCells) {
        if (!isRecord(cell)) continue;
        for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
          const key = `border${side}`;
          if (!isRecord(cell[key])) {
            cell[key] = {
              color: { rgb: '#000000' },
              width: { v: 1 },
              padding: 0,
              dashStyle: 1,
            };
          }
        }
      }
    }
  }
}

function preserveWordSnapshotMetadata(
  current: Record<string, unknown>,
  source: Record<string, unknown>,
) {
  const currentBody = current.body;
  const sourceBody = source.body;
  if (!isRecord(currentBody) || !isRecord(sourceBody)) return current;
  const sourceParagraphs = sourceBody.sourceParagraphs;
  const result = {
    ...current,
    snapshotFormatVersion: Math.max(
      Number(current.snapshotFormatVersion ?? 0),
      Number(source.snapshotFormatVersion ?? 5),
    ),
    editorMode: 'UNIVER_DOCS',
  } as Record<string, unknown>;
  // Live collections may disappear when their last item is deleted. Only
  // restore import metadata, otherwise deleted pictures/tables reappear.
  const metadataKeys = ['wordImport'] as const;
  for (const key of metadataKeys) {
    if (source[key] !== undefined && current[key] === undefined) result[key] = structuredClone(source[key]);
  }
  if (!Array.isArray(sourceParagraphs)) return result;
  return {
    ...result,
    body: {
      ...currentBody,
      sourceParagraphs: structuredClone(sourceParagraphs),
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function locateMarker(snapshot: IDocumentData | undefined, markerId?: string) {
  if (!markerId) return null;
  const stream = snapshot?.body?.dataStream ?? '';
  const range = snapshot?.body?.customRanges?.find((item) => item.rangeId === markerId);
  if (!range) return null;
  return {
    start: range.startIndex,
    end: range.endIndex + 1,
    value: stream.slice(range.startIndex, range.endIndex + 1),
  };
}
