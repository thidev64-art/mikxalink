import { BrowserRouter } from 'react-router-dom';
import { ClerkProvider } from '@clerk/clerk-react';
import { AppRoutes } from './routes';
import { isClerkConfigured, CLERK_PUBLISHABLE_KEY } from '@/hooks/useAuthUser';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';

export function App() {
  const content = (
    <BrowserRouter>
      <ErrorBoundary>
        <AppRoutes />
      </ErrorBoundary>
    </BrowserRouter>
  );

  // Si Clerk est configuré avec une clé valide, injecter ClerkProvider
  if (isClerkConfigured) {
    return (
      <ClerkProvider
        publishableKey={CLERK_PUBLISHABLE_KEY}
        afterSignOutUrl="/login"
      >
        {content}
      </ClerkProvider>
    );
  }

  // Si la clé Clerk n'est pas configurée, démarrer en mode développement sans crash
  return content;
}

export default App;
