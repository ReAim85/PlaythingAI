// /pricing: the credit packs, the free interview after verifying your email, and bring-your-own-key.
import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Grid, Spinner, Text } from '@chakra-ui/react';
import PackGrid from '../components/packGrid';
import {
  Card, Notice, PageTitle, PrimaryButton, PublicPage, SectionLabel, TextLink,
} from '../components/layout';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { C, SERIF } from '../lib/theme';

export default function Pricing() {
  const { user } = useAuth();
  const [packs, setPacks] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api('/api/billing/packs')
      .then((data) => {
        if (!cancelled) setPacks(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <PublicPage>
      <PageTitle eyebrow="Pricing" title="Pay per interview. No subscription.">
        Each credit is one live voice interview with Karma, built from your resume and the job description,
        followed by a scored report. Credits never expire.
      </PageTitle>

      <Grid templateColumns={{ base: '1fr', md: '1fr 1fr' }} gap={4} mb={12}>
        <Card>
          <SectionLabel>Your first interview</SectionLabel>
          <Text fontSize="xl" fontFamily={SERIF} mb={2}>Free when you verify your email</Text>
          <Text fontSize="sm" color={C.muted} lineHeight="1.7">
            Sign up and confirm your email address, and we add 1 free interview credit, so you can try the whole flow:
            ATS score, a short live interview (up to 5 minutes) and the report.
          </Text>
        </Card>
        <Card>
          <SectionLabel>Bring your own key</SectionLabel>
          <Text fontSize="xl" fontFamily={SERIF} mb={2}>Free with your own Gemini key</Text>
          <Text fontSize="sm" color={C.muted} lineHeight="1.7">
            Have a Google Gemini API key (free to create at aistudio.google.com)? Add it in Settings and every interview
            is free on PlaythingAI. We store it encrypted and only ever show its last 4 characters. Google may charge your
            key under its own pricing.
          </Text>
        </Card>
      </Grid>

      <SectionLabel>Credit packs</SectionLabel>
      {error ? (
        <Text fontSize="sm" color="red.500">Couldn't load the prices right now. Please refresh in a moment.</Text>
      ) : !packs ? (
        <Spinner color={C.navy} />
      ) : (
        <>
          {!packs.enabled && (
            <Notice><b>Payments are coming soon.</b> Sign up now and use your free interview in the meantime.</Notice>
          )}
          <PackGrid
            packs={packs.packs || []}
            action={packs.enabled ? (pack) => (
              <PrimaryButton as={RouterLink} to={user ? '/app/billing' : '/signup'} w="full">
                {user ? `Buy ${pack.name || `${pack.credits} credits`}` : 'Sign up to buy'}
              </PrimaryButton>
            ) : null}
          />
          <Text fontSize="xs" color={C.muted} mt={4}>
            Prices are in Indian rupees. Payments are handled by Razorpay: UPI, cards, netbanking and wallets.
            See the <TextLink to="/refunds">refund policy</TextLink>.
          </Text>
        </>
      )}

      <Box bg={C.navy} borderRadius="2xl" p={{ base: 8, md: 12 }} textAlign="center" mt={14}>
        <Text color="white" fontSize={{ base: '2xl', md: '32px' }} fontFamily={SERIF} lineHeight="1.2" mb={3}>
          Ready to walk in prepared?
        </Text>
        <Text color="rgba(255,255,255,0.6)" fontSize="sm" mb={6}>
          Sign up free and your first interview is on us.
        </Text>
        <PrimaryButton as={RouterLink} to={user ? '/app' : '/signup'} bg="white" color={C.navy}
          _hover={{ bg: C.bgOff, textDecoration: 'none' }}>
          {user ? 'Go to your dashboard' : 'Create your free account'}
        </PrimaryButton>
      </Box>
    </PublicPage>
  );
}
