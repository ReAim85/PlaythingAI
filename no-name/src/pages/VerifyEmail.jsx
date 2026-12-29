import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import { PAYMENTS_ENABLED } from '../lib/business';
import { Spinner, Text, VStack, useToast } from '@chakra-ui/react';
import { api, getToken } from '../lib/api';
import { useAuth } from '../lib/auth';
import { C } from '../lib/theme';
import { AuthCard, PrimaryButton, SecondaryButton } from '../components/layout';

// Opened from the verification email: /verify-email?token=...
export default function VerifyEmail() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const { user, refreshUser } = useAuth();
  const toast = useToast();
  const [result, setResult] = useState(() =>
    token
      ? { status: 'verifying' }
      : { status: 'error', message: 'This link is missing its verification token. Open the link from your email again.' },
  );
  const [resending, setResending] = useState(false);
  const sentRef = useRef(false); // the token works once, so never send it twice

  useEffect(() => {
    if (!token || sentRef.current) return;
    sentRef.current = true;
    // keep the one-time token out of the address bar and the browser history.
    window.history.replaceState(window.history.state, '', window.location.pathname);
    api('/api/auth/verify-email', { method: 'POST', body: { token } })
      .then((data) => {
        setResult({ status: 'done', credits: data.user?.credits ?? 0 });
        // Logged in here? Pick up the new credit and the verified flag.
        if (getToken()) refreshUser().catch(() => {});
      })
      .catch((err) => setResult({ status: 'error', message: err.message }));
  }, [token, refreshUser]);

  const resend = async () => {
    setResending(true);
    try {
      await api('/api/auth/resend-verification', { method: 'POST' });
      toast({ status: 'success', title: 'Verification email sent', description: `Check ${user.email}.`, isClosable: true });
    } catch (err) {
      toast({ status: 'error', title: "Couldn't send the email", description: err.message, isClosable: true });
    } finally {
      setResending(false);
    }
  };

  if (result.status === 'verifying') {
    return (
      <AuthCard title="Verifying your email">
        <VStack py={6}>
          <Spinner color={C.navy} thickness="3px" />
        </VStack>
      </AuthCard>
    );
  }

  if (result.status === 'done') {
    return (
      <AuthCard title="Email verified">
        <VStack align="stretch" spacing={5}>
          <Text fontSize="sm" color={C.body} lineHeight="1.7">
            Thanks for confirming your email.{' '}
            {result.credits > 0
              ? <b>Your free interview is ready.</b>
              : `This inbox has already used its free interview, so ${PAYMENTS_ENABLED ? 'buy a credit or ' : ''}add your own Gemini key to practise.`}
          </Text>
          {user ? (
            <PrimaryButton as={RouterLink} to={result.credits > 0 ? '/app/practice' : '/app'}>
              {result.credits > 0 ? 'Start your free interview' : 'Go to your dashboard'}
            </PrimaryButton>
          ) : (
            <PrimaryButton as={RouterLink} to="/login?next=%2Fapp%2Fpractice">Log in to start</PrimaryButton>
          )}
        </VStack>
      </AuthCard>
    );
  }

  return (
    <AuthCard title="We couldn't verify your email">
      <VStack align="stretch" spacing={5}>
        <Text fontSize="sm" color={C.body} lineHeight="1.7">{result.message}</Text>
        {user && !user.emailVerified ? (
          <PrimaryButton onClick={resend} isLoading={resending}>Resend email</PrimaryButton>
        ) : user ? (
          <PrimaryButton as={RouterLink} to="/app">Go to your dashboard</PrimaryButton>
        ) : (
          <SecondaryButton as={RouterLink} to="/login">Log in to get a new link</SecondaryButton>
        )}
      </VStack>
    </AuthCard>
  );
}
