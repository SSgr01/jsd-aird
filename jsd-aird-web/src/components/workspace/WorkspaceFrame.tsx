import { FullscreenExitOutlined, FullscreenOutlined } from '@ant-design/icons';
import { Button, Tooltip } from 'antd';
import { createContext, forwardRef, useCallback, useContext, useEffect, useRef, useState, type HTMLAttributes } from 'react';
import { WorkspaceFullscreenContext } from './workspace-fullscreen';
import { editorEscapeEvents } from './workspace-escape';
import './workspace-frame.css';

const WorkspaceContext = createContext<{ maximized: boolean; editorMaximized: boolean; toggle: () => void; toggleEditor: () => void } | null>(null);

// Popups are portalled by Ant Design and Univer. Read their presence before
// their Escape handlers run, so closing a popup never also restores the page.
const overlaySelector = [
  '.ant-modal-wrap', '.ant-drawer-open',
  '.ant-select-dropdown:not(.ant-select-dropdown-hidden)',
  '.ant-dropdown:not(.ant-dropdown-hidden)',
  '.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)',
  '.ant-popover:not(.ant-popover-hidden)',
  '[role="dialog"]', '[role="listbox"]', '[role="menu"]:not(.ant-menu-root)',
].join(',');

function hasOpenOverlay() {
  return Array.from(document.querySelectorAll<HTMLElement>(overlaySelector)).some((element) =>
    element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden'
      && !element.closest('[hidden], [aria-hidden="true"]'),
  );
}

export interface WorkspaceFrameProps extends HTMLAttributes<HTMLElement> {
  /** Explicitly enabled only for experiment and document workspaces. */
  maximizable?: boolean;
  /** Let the embedded editor maximize independently of the page toolbar. */
  editorFullscreen?: boolean;
}

/** A stable section: maximizing changes CSS, never the editor's React tree. */
export const WorkspaceFrame = forwardRef<HTMLElement, WorkspaceFrameProps>(function WorkspaceFrame(
  { maximizable = false, editorFullscreen = false, className = '', children, ...props }, ref,
) {
  const [maximized, setMaximized] = useState<'workspace' | 'editor'>();
  const parentToggle = useContext(WorkspaceFullscreenContext);
  const toggle = useCallback(() => setMaximized(value => value ? undefined : 'workspace'), []);
  const toggleEditor = useCallback(() => setMaximized(value => value === 'editor' ? undefined : 'editor'), []);
  const composing = useRef(false);
  const active = maximizable && Boolean(maximized);

  useEffect(() => {
    if (!active) return;
    const bodyOverflow = document.body.style.overflow;
    const rootOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    document.body.classList.add('workspace-is-maximized');
    let overlayAtKeydown = false;
    const startComposition = () => { composing.current = true; };
    const endComposition = () => { composing.current = false; };
    const captureEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') overlayAtKeydown = hasOpenOverlay();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing
        || event.keyCode === 229 || composing.current || overlayAtKeydown || editorEscapeEvents.has(event)) return;
      event.preventDefault();
      setMaximized(undefined);
    };
    window.addEventListener('compositionstart', startComposition, true);
    window.addEventListener('compositionend', endComposition, true);
    window.addEventListener('keydown', captureEscape, true);
    window.addEventListener('keydown', escape);
    return () => {
      document.body.style.overflow = bodyOverflow;
      document.documentElement.style.overflow = rootOverflow;
      document.body.classList.remove('workspace-is-maximized');
      composing.current = false;
      window.removeEventListener('compositionstart', startComposition, true);
      window.removeEventListener('compositionend', endComposition, true);
      window.removeEventListener('keydown', captureEscape, true);
      window.removeEventListener('keydown', escape);
    };
  }, [active]);

  return <WorkspaceContext.Provider value={maximizable ? { maximized: active && maximized === 'workspace', editorMaximized: active && maximized === 'editor', toggle, toggleEditor } : null}>
    <WorkspaceFullscreenContext.Provider value={maximizable ? (editorFullscreen ? toggleEditor : toggle) : parentToggle}>
      <section {...props} ref={ref} className={`workspace-frame ${className}`}
        data-maximized={active && maximized === 'workspace' || undefined}
        data-editor-maximized={active && maximized === 'editor' || undefined}>
        {children}
      </section>
    </WorkspaceFullscreenContext.Provider>
  </WorkspaceContext.Provider>;
});

/** Place last in the existing toolbar. Renders nothing without explicit opt-in. */
export function WorkspaceMaximizeButton({ targetLabel = '工作区', iconOnly = false, mode = 'workspace' }: { targetLabel?: string; iconOnly?: boolean; mode?: 'workspace' | 'editor' }) {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) return null;
  const maximized = mode === 'editor' ? workspace.editorMaximized : workspace.maximized;
  const label = maximized ? '还原' : '全屏';
  return <Tooltip title={maximized ? `还原${targetLabel}（Esc）` : `全屏${targetLabel}`}>
    <Button className="workspace-maximize-button" type={iconOnly ? 'text' : undefined} aria-label={label} aria-pressed={maximized}
      icon={maximized ? <FullscreenExitOutlined /> : <FullscreenOutlined />}
      onMouseDown={(event) => event.preventDefault()} onClick={mode === 'editor' ? workspace.toggleEditor : workspace.toggle}>{iconOnly ? null : label}</Button>
  </Tooltip>;
}
