// /app/settings: profile, Gemini key (BYOK), password, data export and account deletion.
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Flex, Link, Text, VStack, useToast } from '@chakra-ui/react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { passwordError } from '../lib/validation';
import { C } from '../lib/theme';
import {
  AppPage, Card, PageTitle, PrimaryButton, SecondaryButton, SectionLabel, TextField,
} from '../components/layout';

function ProfileSection() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(user.name || '');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Enter your name.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const data = await api('/api/account', { method: 'PATCH', body: { name: name.trim() } });
      setUser(data.user);
      toast({ status: 'success', title: 'Name saved', isClosable: true });
    } catch (err) {
      toast({ status: 'error', title: "Couldn't save your name", description: err.message, isClosable: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <SectionLabel>Profile</SectionLabel>
      <Box as="form" onSubmit={save} noValidate>
        <VStack align="stretch" spacing={4}>
          <TextField label="Name" autoComplete="name" maxLength={100} value={name} error={error}
            onChange={(e) => setName(e.target.value)} />
          <TextField label="Email" value={user.email} isReadOnly bg={C.bgOff} />
          <Box>
            <PrimaryButton type="submit" size="sm" isLoading={busy}>Save name</PrimaryButton>
          </Box>
        </VStack>
      </Box>
    </Card>
  );
}

function GeminiKeySection() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [apiKey, setApiKey] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null); // 'save' | 'remove'

  const save = async (e) => {
    e.preventDefault();
    const key = apiKey.trim();
    if (!key) {
      setError('Paste your Gemini API key.');
      return;
    }
    setError(null);
    setBusy('save');
    try {
      const data = await api('/api/account/gemini-key', { method: 'PUT', body: { apiKey: key } });
      setUser(data.user);
      setApiKey('');
      toast({ status: 'success', title: 'Gemini key saved', description: 'Interviews on your own key are free.', isClosable: true });
    } catch (err) {
      if (err.code === 'invalid_gemini_key') setError(err.message);
      else toast({ status: 'error', title: "Couldn't save the key", description: err.message, isClosable: true });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('remove');
    try {
      const data = await api('/api/account/gemini-key', { method: 'DELETE' });
      setUser(data.user);
      toast({ status: 'success', title: 'Gemini key removed', isClosable: true });
    } catch (err) {
      toast({ status: 'error', title: "Couldn't remove the key", description: err.message, isClosable: true });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card>
      <SectionLabel>Your Gemini key (free interviews)</SectionLabel>
      <Text fontSize="sm" color={C.body} lineHeight="1.7" mb={3}>
        Bring your own Google Gemini API key and every interview is free on PlaythingAI. Resume parsing uses your key too.
      </Text>
      <Box as="ol" pl={5} mb={3} fontSize="sm" color={C.muted} lineHeight="1.8">
        <li>
          Open{' '}
          <Link href="https://aistudio.google.com/apikey" isExternal color={C.heading} textDecoration="underline">
            aistudio.google.com
          </Link>{' '}
          and sign in with your Google account.
        </li>
        <li>Click <b>Create API key</b> and copy it.</li>
        <li>Paste it below. We check it with Google, store it encrypted, and only ever show its last 4 characters.</li>
      </Box>
      <Text fontSize="xs" color={C.muted} mb={5}>
        Google may charge your key for usage under its own pricing and free-tier limits.
      </Text>

      {user.hasGeminiKey && (
        <Flex align="center" justify="space-between" gap={3} wrap="wrap" bg={C.bgOff} border="1px solid"
          borderColor={C.border} borderRadius="lg" px={4} py={3} mb={4}>
          <Text fontSize="sm" color={C.body}>Saved key: <b>…{user.geminiKeyLast4}</b></Text>
          <SecondaryButton size="sm" onClick={remove} isLoading={busy === 'remove'}>Remove key</SecondaryButton>
        </Flex>
      )}

      <Box as="form" onSubmit={save} noValidate>
        <VStack align="stretch" spacing={3}>
          <TextField label={user.hasGeminiKey ? 'Replace with a new key' : 'Gemini API key'} type="password"
            autoComplete="off" spellCheck={false} placeholder="AIza…" value={apiKey} error={error}
            onChange={(e) => setApiKey(e.target.value)} />
          <Box>
            <PrimaryButton type="submit" size="sm" isLoading={busy === 'save'} loadingText="Checking key">
              Save key
            </PrimaryButton>
          </Box>
        </VStack>
      </Box>
    </Card>
  );
}

function PasswordSection() {
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    const found = {
      current: current ? null : 'Enter your current password.',
      next: passwordError(next),
      confirm: next === confirm ? null : "The passwords don't match.",
    };
    setErrors(found);
    if (found.current || found.next || found.confirm) return;
    setBusy(true);
    try {
      await api('/api/account/change-password', { method: 'POST', body: { currentPassword: current, newPassword: next } });
      setCurrent('');
      setNext('');
      setConfirm('');
      toast({ status: 'success', title: 'Password changed', description: "You've been logged out on your other devices.", isClosable: true });
    } catch (err) {
      toast({ status: 'error', title: "Couldn't change your password", description: err.message, isClosable: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <SectionLabel>Change password</SectionLabel>
      <Box as="form" onSubmit={save} noValidate>
        <VStack align="stretch" spacing={4}>
          <TextField label="Current password" type="password" autoComplete="current-password" value={current}
            error={errors.current} onChange={(e) => setCurrent(e.target.value)} />
          <TextField label="New password" type="password" autoComplete="new-password" maxLength={128} value={next}
            error={errors.next} helper="At least 8 characters." onChange={(e) => setNext(e.target.value)} />
          <TextField label="Confirm new password" type="password" autoComplete="new-password" maxLength={128}
            value={confirm} error={errors.confirm} onChange={(e) => setConfirm(e.target.value)} />
          <Box>
            <PrimaryButton type="submit" size="sm" isLoading={busy}>Change password</PrimaryButton>
          </Box>
        </VStack>
      </Box>
    </Card>
  );
}

function DataSection() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const exportData = async () => {
    setBusy(true);
    try {
      const data = await api('/api/account/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `playthingai-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      toast({ status: 'error', title: "Couldn't export your data", description: err.message, isClosable: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <SectionLabel>Your data</SectionLabel>
      <Text fontSize="sm" color={C.body} lineHeight="1.7" mb={4}>
        Download everything we hold about you as a JSON file: your profile, resume analyses, interviews,
        payments and credit history.
      </Text>
      <SecondaryButton size="sm" onClick={exportData} isLoading={busy}>Export my data</SecondaryButton>
    </Card>
  );
}

function DeleteSection() {
  const { clearSession } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const remove = async (e) => {
    e.preventDefault();
    if (!password) {
      setError('Enter your password to confirm.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await api('/api/account', { method: 'DELETE', body: { password } });
      navigate('/', { replace: true });
      clearSession();
      toast({ status: 'success', title: 'Your account has been deleted', isClosable: true });
    } catch (err) {
      toast({ status: 'error', title: "Couldn't delete your account", description: err.message, isClosable: true });
      setBusy(false);
    }
  };

  return (
    <Card borderColor="red.200">
      <SectionLabel color="red.500">Delete account</SectionLabel>
      <Text fontSize="sm" color={C.body} lineHeight="1.7" mb={2}>
        <b>This can't be undone.</b> Deleting your account permanently removes your profile, resume analyses,
        interview transcripts and reports, your saved Gemini key and any unused credits.
      </Text>
      <Text fontSize="sm" color={C.muted} lineHeight="1.7" mb={4}>
        Payment records are kept, no longer linked to you, because we have to keep them for accounting.
        Export your data first if you want a copy.
      </Text>
      <Box as="form" onSubmit={remove} noValidate>
        <VStack align="stretch" spacing={3}>
          <TextField label="Your password" type="password" autoComplete="current-password" value={password}
            error={error} onChange={(e) => setPassword(e.target.value)} />
          <Box>
            <PrimaryButton type="submit" size="sm" bg="red.600" isLoading={busy}
              _hover={{ bg: 'red.700', _disabled: { bg: 'red.600' } }}>
              Delete my account permanently
            </PrimaryButton>
          </Box>
        </VStack>
      </Box>
    </Card>
  );
}

export default function Settings() {
  return (
    <AppPage maxW="760px">
      <PageTitle eyebrow="Settings" title="Your account" />
      <VStack spacing={5} align="stretch">
        <ProfileSection />
        <GeminiKeySection />
        <PasswordSection />
        <DataSection />
        <DeleteSection />
      </VStack>
    </AppPage>
  );
}
