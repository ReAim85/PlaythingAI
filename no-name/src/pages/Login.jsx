import { useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { Box, Flex, VStack, useToast } from '@chakra-ui/react';
import { useAuth } from '../lib/auth';
import { emailError } from '../lib/validation';
import { AuthCard, PrimaryButton, TextField, TextLink } from '../components/layout';

// Only paths on this site, so ?next= can't bounce people to another site after logging in.
function safeNext(value) {
  return value && /^\/(?![/\\])/.test(value) ? value : '/app';
}

export default function Login() {
  const { user, login } = useAuth();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  // Already logged in, or just logged in: go where they were heading.
  if (user) return <Navigate to={next} replace />;

  const submit = async (e) => {
    e.preventDefault();
    const found = { email: emailError(email), password: password ? null : 'Enter your password.' };
    setErrors(found);
    if (found.email || found.password) return;
    setBusy(true);
    try {
      await login(email.trim(), password);
    } catch (err) {
      toast({ status: 'error', title: "Couldn't log in", description: err.message, isClosable: true });
      setBusy(false);
    }
  };

  return (
    <AuthCard
      title="Welcome back"
      subtitle="Log in to practise interviews and see your past reports."
      footer={<>New to PlaythingAI? <TextLink to="/signup">Create an account</TextLink></>}
    >
      <Box as="form" onSubmit={submit} noValidate>
        <VStack spacing={4} align="stretch">
          <TextField label="Email" type="email" autoComplete="email" value={email} error={errors.email}
            onChange={(e) => setEmail(e.target.value)} />
          <TextField label="Password" type="password" autoComplete="current-password" value={password}
            error={errors.password} onChange={(e) => setPassword(e.target.value)} />
          <Flex justify="flex-end">
            <TextLink to="/forgot-password" fontSize="sm">Forgot password?</TextLink>
          </Flex>
          <PrimaryButton type="submit" isLoading={busy} loadingText="Logging in">Log in</PrimaryButton>
        </VStack>
      </Box>
    </AuthCard>
  );
}
