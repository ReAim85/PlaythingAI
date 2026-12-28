import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Box, Text, VStack, useToast } from '@chakra-ui/react';
import { useAuth } from '../lib/auth';
import { emailError, passwordError } from '../lib/validation';
import { C } from '../lib/theme';
import { AuthCard, PrimaryButton, TextField, TextLink } from '../components/layout';

export default function Signup() {
  const { user, signup } = useAuth();
  const toast = useToast();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  // Signed up (or already logged in): the dashboard shows the verify-email banner next.
  if (user) return <Navigate to="/app" replace />;

  const submit = async (e) => {
    e.preventDefault();
    const found = {
      name: name.trim() ? null : 'Enter your name.',
      email: emailError(email),
      password: passwordError(password),
    };
    setErrors(found);
    if (found.name || found.email || found.password) return;
    setBusy(true);
    try {
      await signup({ name: name.trim(), email: email.trim(), password });
      toast({
        status: 'success',
        title: 'Account created',
        description: `We sent a verification link to ${email.trim()}. Verify it to get your free interview.`,
        isClosable: true,
      });
    } catch (err) {
      toast({ status: 'error', title: "Couldn't create your account", description: err.message, isClosable: true });
      setBusy(false);
    }
  };

  return (
    <AuthCard
      title="Create your account"
      subtitle="Your first interview is free once you verify your email."
      footer={<>Already have an account? <TextLink to="/login">Log in</TextLink></>}
    >
      <Box as="form" onSubmit={submit} noValidate>
        <VStack spacing={4} align="stretch">
          <TextField label="Name" autoComplete="name" maxLength={100} value={name} error={errors.name}
            onChange={(e) => setName(e.target.value)} />
          <TextField label="Email" type="email" autoComplete="email" value={email} error={errors.email}
            onChange={(e) => setEmail(e.target.value)} />
          <TextField label="Password" type="password" autoComplete="new-password" maxLength={128} value={password}
            error={errors.password} helper="At least 8 characters."
            onChange={(e) => setPassword(e.target.value)} />
          <PrimaryButton type="submit" isLoading={busy} loadingText="Creating account">Create account</PrimaryButton>
          <Text fontSize="xs" color={C.muted} lineHeight="1.6">
            By creating an account you agree to our <TextLink to="/terms">Terms of Service</TextLink> and{' '}
            <TextLink to="/privacy">Privacy Policy</TextLink>.
          </Text>
        </VStack>
      </Box>
    </AuthCard>
  );
}
