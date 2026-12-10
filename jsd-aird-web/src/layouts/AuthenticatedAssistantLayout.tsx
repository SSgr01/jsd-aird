import { lazy, Suspense, useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { ContentBoundary } from '@/components/loading/ContentBoundary';
import { AuthGate } from '@/components/auth/AuthGate';
import { hasPermission } from '@/routes/route-permissions';
import { getSessionEpoch } from '@/services/http/auth-events';
import { useAuthStore } from '@/stores/auth-store';

let prewarmRequestedFor = -1;

const FirstLoginPasswordDialog = lazy(async () => ({
  default: (await import('@/app/providers/FirstLoginPasswordDialog')).FirstLoginPasswordDialog,
}));

const OperationAssistant = lazy(async () => ({
  default: (await import('@/components/operation-assistant/OperationAssistant')).OperationAssistant,
}));

/** Stays mounted across both the regular shell and standalone workspaces. */
export function AuthenticatedAssistantLayout() {
  const firstLogin = useAuthStore((state) => state.firstLoginPrompt && state.status === 'authenticated');
  const canPrewarm = useAuthStore((state) => state.status === 'authenticated'
    && Boolean(state.user && hasPermission('ai.use', state.user.permissions)));
  const workbenchOpen = useLocation().pathname === '/assistant';
  const sessionEpoch = getSessionEpoch();
  useEffect(() => {
    if (!canPrewarm || workbenchOpen || prewarmRequestedFor === sessionEpoch) return;
    const prewarm = () => {
      if (getSessionEpoch() !== sessionEpoch || prewarmRequestedFor === sessionEpoch) return;
      prewarmRequestedFor = sessionEpoch;
      void fetch('/agent/_workbench/prewarm', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
      }).catch(() => { /* DSH starts on demand when prewarming is unavailable. */ });
    };
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(prewarm, { timeout: 1500 });
      return () => window.cancelIdleCallback(handle);
    }
    const handle = window.setTimeout(prewarm, 1500);
    return () => window.clearTimeout(handle);
  }, [canPrewarm, workbenchOpen, sessionEpoch]);

  return (
    <AuthGate>
      <ContentBoundary startup><Outlet /></ContentBoundary>
      {firstLogin && <Suspense fallback={null}><FirstLoginPasswordDialog /></Suspense>}
      <Suspense fallback={null}>
        <OperationAssistant />
      </Suspense>
    </AuthGate>
  );
}
