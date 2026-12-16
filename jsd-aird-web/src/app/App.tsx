import { RouterProvider } from 'react-router-dom';
import { Suspense, useEffect } from 'react';

import { AppProviders } from '@/app/providers/AppProviders';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { router } from '@/routes/router';
import { StartupSkeleton } from '@/components/loading/StartupSkeleton';

export function App() {
  useEffect(() => {
    // Serve Unicode subsets locally without blocking the usable system-font UI.
    void import('@/styles/fonts.css').catch(() => undefined);
    // The reference layout only refines mounted pages; defer it so the startup
    // skeleton and login screen do not pay for it in the critical CSS bundle.
    void import('@/styles/reference-layout.css').catch(() => undefined);
  }, []);

  return (
    <ErrorBoundary>
      <AppProviders>
        <Suspense fallback={<StartupSkeleton />}>
          <RouterProvider router={router} future={{ v7_startTransition: true }} />
        </Suspense>
      </AppProviders>
    </ErrorBoundary>
  );
}
