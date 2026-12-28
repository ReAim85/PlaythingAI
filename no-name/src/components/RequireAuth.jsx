import { Navigate, useLocation } from 'react-router-dom';
import { Text, VStack } from '@chakra-ui/react';
import { useAuth } from '../lib/auth';
import { C } from '../lib/theme';
import { FullPageSpinner, PrimaryButton, PublicPage } from './layout';

// Guards everything under /app: waits for the saved session to load, then shows the page or sends the
// visitor to /login with ?next= so they land back here after logging in.
export default function RequireAuth({ children }) {
  const { user, status, retry } = useAuth();
  const location = useLocation();

  if (status === 'loading') return <FullPageSpinner />;
  if (user) return children;

  if (status === 'error') {
    return (
      <PublicPage>
        <VStack spacing={4} py={10} textAlign="center">
          <Text fontSize="lg" fontWeight="600">We can't reach PlaythingAI right now.</Text>
          <Text fontSize="sm" color={C.muted}>Check your connection and try again.</Text>
          <PrimaryButton onClick={retry}>Try again</PrimaryButton>
        </VStack>
      </PublicPage>
    );
  }

  const next = `${location.pathname}${location.search}`;
  return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
}
