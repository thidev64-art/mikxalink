import { BrowserRouter, useLocation } from 'react-router-dom';
import { ClerkProvider } from '@clerk/clerk-react';
import { AppRoutes } from './routes';
import { isClerkConfigured, CLERK_PUBLISHABLE_KEY } from '@/hooks/useAuthUser';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';

/**
 * Détermine les routes publiques accessibles par les clients du portail captif
 * sans aucune dépendance au SDK ou au domaine Clerk (*.clerk.accounts.dev).
 */
export function isPublicNoAuthPath(pathname: string): boolean {
  return (
    pathname === '/buy' ||
    pathname.startsWith('/buy/') ||
    pathname === '/points-de-vente' ||
    pathname.startsWith('/points-de-vente/')
  );
}

function AppRouterShell() {
  const { pathname } = useLocation();

  if (isPublicNoAuthPath(pathname) || !isClerkConfigured) {
    return <AppRoutes />;
  }

  return (
    <ClerkProvider
      publishableKey={CLERK_PUBLISHABLE_KEY}
      afterSignOutUrl="/login"
    >
      <AppRoutes />
    </ClerkProvider>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <AppRouterShell />
      </BrowserRouter>
    </ErrorBoundary>
  );
}

export default App;
