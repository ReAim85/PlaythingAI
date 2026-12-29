import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Box, Text, VStack, useToast } from '@chakra-ui/react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { passwordError } from '../lib/validation';
import { C } from '../lib/theme';
import { AuthCard, PrimaryButton, TextField, TextLink } from '../components/layout';

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token');
  const { clearSession } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  // keep the one-time token out of the address bar and the browser history.
  useEffect(() => {
    if (token) window.history.replaceState(window.history.state, '', window.location.pathname);
  }, [token]);

  if (!token) {
    return (
      <AuthCard title="This link is incomplete" footer={<TextLink to="/login">Back to log in</TextLink>}>
        <Text fontSize="sm" color={C.body} lineHeight="1.7">
          The reset link is missing its token. Open the link from your email again, or{' '}
          <TextLink to="/forgot-password">ask for a new one</TextLink>.
        </Text>
      </AuthCard>
    );
  }

  const submit = async (e) => {
    e.preventDefault();
    const found = {
      password: passwordError(password),
      confirm: password === confirm ? null : "The passwords don't match.",
    };
    setErrors(found);
    if (found.password || found.confirm) return;
    setBusy(true);
    try {
      await api('/api/auth/reset-password', { method: 'POST', body: { token, password } });
      // The server logs this account out everywhere, so drop any session saved in this browser too.
      clearSession();
      toast({ status: 'success', title: 'Password updated', description: 'Log in with your new password.', isClosable: true });
      navigate('/login', { replace: true });
    } catch (err) {
      toast({ status: 'error', title: "Couldn't reset your password", description: err.message, isClosable: true });
      setBusy(false);
    }
  };

  return (
    <AuthCard
      title="Choose a new password"
      subtitle="You'll be logged out on every device, then you can log in with the new password."
      footer={<>Link expired? <TextLink to="/forgot-password">Get a new one</TextLink></>}
    >
      <Box as="form" onSubmit={submit} noValidate>
        <VStack spacing={4} align="stretch">
          <TextField label="New password" type="password" autoComplete="new-password" maxLength={128}
            value={password} error={errors.password} helper="At least 8 characters."
            onChange={(e) => setPassword(e.target.value)} />
          <TextField label="Confirm new password" type="password" autoComplete="new-password" maxLength={128}
            value={confirm} error={errors.confirm} onChange={(e) => setConfirm(e.target.value)} />
          <PrimaryButton type="submit" isLoading={busy} loadingText="Saving">Set new password</PrimaryButton>
        </VStack>
      </Box>
    </AuthCard>
  );
}
