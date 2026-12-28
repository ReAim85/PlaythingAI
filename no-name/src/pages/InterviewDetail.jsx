// /app/interviews/:id: a past interview's report (GET /api/interviews/:id).
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Badge, Flex, HStack, Text, VStack, useToast } from '@chakra-ui/react';
import InterviewReport from '../components/interviewReport';
import {
  AppPage, Card, FullPageSpinner, PageTitle, PrimaryButton, SecondaryButton, TextLink,
} from '../components/layout';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { formatDateTime, formatDuration } from '../lib/format';
import { downloadReportPdf } from '../lib/report';
import { C } from '../lib/theme';

function noReportMessage(status) {
  if (status === 'failed') return "This interview didn't connect, so there's no report.";
  if (status === 'started') return "This interview hasn't been finished, so there's no report yet.";
  if (status === 'completed') return 'We saved this interview but couldn\'t score it at the time.';
  return "There's no evaluation for this interview.";
}

export default function InterviewDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const [interview, setInterview] = useState(null);
  const [error, setError] = useState(null);
  const [downloading, setDownloading] = useState(false);
  const [scoring, setScoring] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api(`/api/interviews/${encodeURIComponent(id)}`)
      .then((data) => {
        if (!cancelled) setInterview(data.interview);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  const download = async () => {
    setDownloading(true);
    try {
      await downloadReportPdf({
        jobTitle: interview.jobTitle,
        candidateName: user.name,
        date: interview.endedAt || interview.startedAt,
        evaluation: interview.evaluation,
        overallScore: interview.overallScore,
        transcript: interview.transcript || [],
      });
    } finally {
      setDownloading(false);
    }
  };

  // a saved interview whose scoring failed (the 502 case) can be scored again with its saved transcript.
  const scoreNow = async () => {
    setScoring(true);
    try {
      const body = { transcript: interview.transcript };
      if (Number.isInteger(interview.durationSeconds)) body.durationSeconds = interview.durationSeconds;
      const data = await api(`/api/interviews/${encodeURIComponent(interview.id)}/complete`, { method: 'POST', body });
      setInterview(data.interview);
    } catch (err) {
      toast({ status: 'error', title: "Couldn't score the interview", description: err.message, isClosable: true });
    } finally {
      setScoring(false);
    }
  };

  if (error) {
    return (
      <AppPage maxW="720px">
        <PageTitle eyebrow="Interview report" title="Couldn't load this report">{error}</PageTitle>
        <TextLink to="/app">Back to the dashboard</TextLink>
      </AppPage>
    );
  }
  if (!interview) return <FullPageSpinner />;

  return (
    <AppPage maxW="760px">
      <TextLink to="/app" fontSize="sm">← Dashboard</TextLink>
      <Flex mt={4} mb={2} justify="space-between" align="flex-start" gap={4} wrap="wrap">
        <PageTitle eyebrow="Interview report" title={interview.jobTitle || 'Interview'} />
        {interview.evaluation && (
          <SecondaryButton onClick={download} isLoading={downloading}>Download PDF</SecondaryButton>
        )}
      </Flex>
      <HStack spacing={3} mb={6} mt={-4} flexWrap="wrap">
        <Text fontSize="sm" color={C.muted}>{formatDateTime(interview.startedAt)}</Text>
        {interview.durationSeconds != null && (
          <Text fontSize="sm" color={C.muted}>· {formatDuration(interview.durationSeconds)}</Text>
        )}
        <Badge variant="subtle">{interview.mode === 'byok' ? 'Own Gemini key' : '1 credit'}</Badge>
      </HStack>

      {interview.evaluation ? (
        <InterviewReport
          evaluation={interview.evaluation}
          overallScore={interview.overallScore}
          transcript={interview.transcript || []}
        />
      ) : (
        <Card>
          <VStack align="flex-start" spacing={3}>
            <Text fontSize="sm" color={C.body}>{noReportMessage(interview.status)}</Text>
            {interview.status === 'completed' && interview.transcript?.length > 0 ? (
              <PrimaryButton size="sm" onClick={scoreNow} isLoading={scoring} loadingText="Scoring">
                Score it now
              </PrimaryButton>
            ) : (
              <TextLink to="/app/practice" fontSize="sm">Start a new practice interview</TextLink>
            )}
          </VStack>
        </Card>
      )}
    </AppPage>
  );
}
