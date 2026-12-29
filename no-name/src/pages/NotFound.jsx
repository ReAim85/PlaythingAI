import { Link as RouterLink } from 'react-router-dom';
import { PAYMENTS_ENABLED } from '../lib/business';
import { HStack } from '@chakra-ui/react';
import { useAuth } from '../lib/auth';
import { PageTitle, PrimaryButton, PublicPage, SecondaryButton } from '../components/layout';

export default function NotFound() {
  const { user } = useAuth();
  return (
    <PublicPage maxW="720px">
      <PageTitle eyebrow="404" title="Page not found">
        The page you're looking for doesn't exist or has moved.
      </PageTitle>
      <HStack spacing={3}>
        <PrimaryButton as={RouterLink} to={user ? '/app' : '/'}>{user ? 'Go to your dashboard' : 'Go to the home page'}</PrimaryButton>
        {PAYMENTS_ENABLED && <SecondaryButton as={RouterLink} to="/pricing">See pricing</SecondaryButton>}
      </HStack>
    </PublicPage>
  );
}
