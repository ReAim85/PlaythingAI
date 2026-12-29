import { useEffect, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { PAYMENTS_ENABLED } from '../lib/business';
import { Badge, Box, Flex, Grid, HStack, Spinner, Text, VStack, useToast } from '@chakra-ui/react';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDate } from '../lib/format';
import { completeInterview, savedInterviews } from '../lib/savedInterviews';
import { C, SERIF } from '../lib/theme';
import { AppPage, Card, PageTitle, PrimaryButton, SectionLabel, TextLink } from '../components/layout';

const STATUS_LABELS = { started: 'In progress', completed: 'Completed', failed: "Didn't connect", abandoned: 'Not finished' };

function Row({ to, children }) {
  return (
    <Flex as={RouterLink} to={to} align="center" justify="space-between" gap={4} py={3} px={2} mx={-2}
      borderRadius="lg" _hover={{ bg: C.bgOff }} borderBottom="1px solid" borderColor={C.border}
      _last={{ borderBottom: 'none' }}>
      {children}
    </Flex>
  );
}

function ListState({ items, error, empty }) {
  if (error) return <Text fontSize="sm" color="red.500">{error}</Text>;
  if (!items) return <Spinner size="sm" color={C.navy} />;
  if (!items.length) return <Text fontSize="sm" color={C.muted}>{empty}</Text>;
  return null;
}

// Interviews cut off by a reload, a crash or an expired login: their transcript is still in this browser.
function UnfinishedInterviews({ userId }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [items] = useState(() => savedInterviews(userId));
  const [busyId, setBusyId] = useState(null);

  const finish = async (item) => {
    setBusyId(item.interviewId);
    try {
      await completeInterview(item);
    } catch (err) {
      toast({ status: 'warning', title: "We couldn't write the report yet", description: err.message, isClosable: true });
      if (!err.status) { // offline: stay here, the copy is safe
        setBusyId(null);
        return;
      }
    }
    navigate(`/app/interviews/${item.interviewId}`);
  };

  return items.map((item) => (
    <Card key={item.interviewId} mb={4} bg="#fffbeb" borderColor="#fde68a">
      <Flex align="center" justify="space-between" gap={4} wrap="wrap">
        <Text fontSize="sm" color="#92400e">
          Your interview for <b>{item.jobTitle || 'your role'}</b> was cut off, but we kept what you said.
        </Text>
        <PrimaryButton size="sm" onClick={() => finish(item)} isLoading={busyId === item.interviewId}
          loadingText="Writing your report" isDisabled={Boolean(busyId)}>
          Finish your interview report
        </PrimaryButton>
      </Flex>
    </Card>
  ));
}

export default function Dashboard() {
  const { user, refreshUser } = useAuth();
  const [interviews, setInterviews] = useState(null);
  const [analyses, setAnalyses] = useState(null);
  const [error, setError] = useState(null);
  const verified = user.emailVerified;

  // Credits can change on the server (payments by webhook, refunds), so fetch them fresh here.
  useEffect(() => {
    refreshUser().catch(() => {});
  }, [refreshUser]);

  // Both lists need a verified email.
  useEffect(() => {
    if (!verified) return undefined;
    let cancelled = false;
    Promise.all([api('/api/interviews'), api('/api/resume/analyses')])
      .then(([i, a]) => {
        if (cancelled) return;
        setInterviews(i.interviews || []);
        setAnalyses(a.analyses || []);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [verified]);

  const firstName = (user.name || '').trim().split(/\s+/)[0];

  return (
    <AppPage>
      <PageTitle eyebrow="Dashboard" title={firstName ? `Welcome back, ${firstName}` : 'Welcome back'}>
        Upload a resume, check it against a job description, then practise a live voice interview with Karma.
      </PageTitle>

      <UnfinishedInterviews userId={user.id} />

      <Grid templateColumns={{ base: '1fr', md: 'repeat(3, 1fr)' }} gap={4} mb={8}>
        <Card>
          <SectionLabel>{PAYMENTS_ENABLED ? 'Interview credits' : 'Free interviews left'}</SectionLabel>
          <Text fontSize="40px" fontFamily={SERIF} lineHeight="1" mb={2}>{user.credits}</Text>
          <Text fontSize="sm" color={C.muted} mb={4}>
            {!verified
              ? 'Verify your email to get 1 free interview.'
              : user.credits > 0
                ? PAYMENTS_ENABLED ? 'One credit runs one interview. Credits never expire.' : 'Each one runs one interview.'
                : PAYMENTS_ENABLED ? "You're out of credits." : "You've used your free interviews. Add your own Gemini key to keep practising for free."}
          </Text>
          {PAYMENTS_ENABLED
            ? <TextLink to="/app/billing" fontSize="sm">Buy credits</TextLink>
            : <TextLink to="/app/settings" fontSize="sm">Add your Gemini key</TextLink>}
        </Card>

        <Card>
          <SectionLabel>Your Gemini key</SectionLabel>
          {user.hasGeminiKey ? (
            <>
              <Text fontSize="sm" color={C.body} mb={2}>
                Saved <Badge colorScheme="green" ml={1}>…{user.geminiKeyLast4}</Badge>
              </Text>
              <Text fontSize="sm" color={C.muted} mb={4}>Interviews on your own key are free.</Text>
            </>
          ) : (
            <Text fontSize="sm" color={C.muted} mb={4}>
              Not added. Add your own Google Gemini key and every interview is free.
            </Text>
          )}
          <TextLink to="/app/settings" fontSize="sm">{user.hasGeminiKey ? 'Manage key' : 'Add a key'}</TextLink>
        </Card>

        <Card bg={C.navy} borderColor={C.navy}>
          <Text fontSize="xs" fontWeight="600" color="rgba(255,255,255,0.5)" letterSpacing="0.14em"
            textTransform="uppercase" mb={3}>
            Practise
          </Text>
          <Text color="white" fontSize="lg" fontFamily={SERIF} mb={4} lineHeight="1.3">
            Ready for your next round?
          </Text>
          <PrimaryButton as={RouterLink} to="/app/practice" bg="white" color={C.navy}
            _hover={{ bg: C.bgOff, textDecoration: 'none' }}>
            Start a practice interview
          </PrimaryButton>
        </Card>
      </Grid>

      {verified && (
        <Grid templateColumns={{ base: '1fr', lg: '3fr 2fr' }} gap={4}>
          <Card>
            <SectionLabel>Past interviews</SectionLabel>
            <ListState items={interviews} error={error} empty="No interviews yet. Your reports will show up here." />
            <VStack align="stretch" spacing={0}>
              {(interviews || []).map((iv) => (
                <Row key={iv.id} to={`/app/interviews/${iv.id}`}>
                  <Box minW={0}>
                    <Text fontSize="sm" fontWeight="600" noOfLines={1}>{iv.jobTitle || 'Interview'}</Text>
                    <HStack spacing={2} mt={1}>
                      <Text fontSize="xs" color={C.muted}>{formatDate(iv.startedAt)}</Text>
                      <Badge fontSize="10px" variant="subtle">{iv.mode === 'byok' ? 'Own key' : 'Credit'}</Badge>
                      <Text fontSize="xs" color={C.muted}>
                        {iv.status === 'completed' && iv.overallScore == null ? 'Report pending' : STATUS_LABELS[iv.status] || iv.status}
                      </Text>
                    </HStack>
                  </Box>
                  <Text fontSize="lg" fontFamily={SERIF} whiteSpace="nowrap">
                    {iv.overallScore != null ? `${Number(iv.overallScore).toFixed(1)}/10` : '–'}
                  </Text>
                </Row>
              ))}
            </VStack>
          </Card>

          <Card>
            <SectionLabel>Resume analyses</SectionLabel>
            <ListState items={analyses} error={error} empty="No analyses yet. Start a practice interview to upload your resume." />
            <VStack align="stretch" spacing={0}>
              {(analyses || []).map((a) => (
                <Row key={a.id} to={`/app/practice?analysis=${a.id}`}>
                  <Box minW={0}>
                    <Text fontSize="sm" fontWeight="600" noOfLines={1}>{a.jobTitle || 'Analysis'}</Text>
                    <Text fontSize="xs" color={C.muted} mt={1}>{formatDate(a.createdAt)} · Interview on this</Text>
                  </Box>
                  <Text fontSize="sm" fontWeight="600" whiteSpace="nowrap">ATS {a.atsScore ?? '–'}</Text>
                </Row>
              ))}
            </VStack>
          </Card>
        </Grid>
      )}
    </AppPage>
  );
}
