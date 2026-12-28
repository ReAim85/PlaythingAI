import { useState } from 'react';
import { Box, Text, VStack, useToast } from '@chakra-ui/react';
import { api } from '../lib/api';
import { emailError } from '../lib/validation';
import { C } from '../lib/theme';
import { AuthCard, PrimaryButton, TextField, TextLink } from '../components/layout';

export default function ForgotPassword() {
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const found = emailError(email);
    setError(found);
    if (found) return;
    setBusy(true);
    try {
      // Always 204: the server never says whether the account exists.
      await api('/api/auth/forgot-password', { method: 'POST', body: { email: email.trim() } });
      setSent(true);
    } catch (err) {
      toast({ status: 'error', title: "Couldn't send the email", description: err.message, isClosable: true });
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <AuthCard title="Check your email" footer={<TextLink to="/login">Back to log in</TextLink>}>
        <Text fontSize="sm" color={C.body} lineHeight="1.7">
          If an account exists for <b>{email.trim()}</b>, we've sent it a link to reset your password.
          It can take a minute to arrive, so check your spam folder too.
        </Text>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Reset your password"
      subtitle="Enter the email you signed up with and we'll send you a reset link."
      footer={<>Remembered it? <TextLink to="/login">Log in</TextLink></>}
    >
      <Box as="form" onSubmit={submit} noValidate>
        <VStack spacing={4} align="stretch">
          <TextField label="Email" type="email" autoComplete="email" value={email} error={error}
            onChange={(e) => setEmail(e.target.value)} />
          <PrimaryButton type="submit" isLoading={busy} loadingText="Sending">Send reset link</PrimaryButton>
        </VStack>
      </Box>
    </AuthCard>
  );
}
