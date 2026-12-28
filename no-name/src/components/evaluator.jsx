// components/Evaluator.jsx
// Saves the finished interview and shows the server's evaluation (POST /api/interviews/:id/complete).
import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, VStack, HStack, Text, Button, Spinner } from '@chakra-ui/react';
import { api } from '../lib/api';
import { downloadReportPdf } from '../lib/report';
import InterviewReport from './interviewReport';

export default function Evaluator({ interviewId, transcript, durationSeconds, atsData, onRestart }) {
  const [interview, setInterview] = useState(null);
  const [error, setError] = useState(null); // { message, canRetry }
  const [attempt, setAttempt] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const loading = !interview && !error;

  useEffect(() => {
    let cancelled = false;
    api(`/api/interviews/${interviewId}/complete`, { method: 'POST', body: { transcript, durationSeconds } })
      .then((data) => {
        if (cancelled) return;
        if (data.interview?.evaluation) setInterview(data.interview);
        else setError({ message: 'Your interview was saved, but the evaluation is missing.', canRetry: true });
      })
      .catch((err) => {
        // 502 means the evaluation itself failed; the transcript is saved, so evaluating again is safe.
        if (!cancelled) setError({ message: err.message, canRetry: err.status === 0 || err.status >= 500 });
      });
    return () => {
      cancelled = true;
    };
  }, [interviewId, transcript, durationSeconds, attempt]);

  const retry = () => {
    setError(null);
    setAttempt((n) => n + 1);
  };

  const download = async () => {
    setDownloading(true);
    try {
      await downloadReportPdf({
        jobTitle: atsData.job_title,
        candidateName: atsData.resume?.name,
        date: interview.endedAt || interview.startedAt || new Date().toISOString(),
        evaluation: interview.evaluation,
        overallScore: interview.overallScore,
        transcript: interview.transcript?.length ? interview.transcript : transcript,
      });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Box minH="100vh" bg="gray.950" p={6} sx={{ fontFamily: "'DM Sans', sans-serif" }}>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@300;400;500;600&family=DM+Serif+Display&display=swap');`}</style>

      <Box maxW="680px" mx="auto">
        {/* Header */}
        <VStack spacing={1} align="flex-start" mb={8}>
          <Text fontSize="xs" fontWeight="600" letterSpacing="0.2em" color="amber.400" textTransform="uppercase">
            Interview Complete
          </Text>
          <Text fontSize="3xl" color="amber.300" sx={{ fontFamily: "'DM Serif Display', serif" }}>
            Evaluation Report
          </Text>
          {atsData.resume?.name && (
            <Text fontSize="sm" color="gray.500">{atsData.resume.name} · {atsData.job_title}</Text>
          )}
        </VStack>

        {loading ? (
          <Box textAlign="center" py={20}>
            <VStack spacing={4}>
              <Spinner size="xl" color="amber.400" thickness="3px" />
              <Text color="gray.500" fontSize="sm">Evaluating your interview…</Text>
              <Text color="gray.700" fontSize="xs">Analysing responses against the job description</Text>
            </VStack>
          </Box>
        ) : error ? (
          <Box bg="rgba(239,68,68,0.08)" border="1px solid" borderColor="red.900" borderRadius="xl" p={6} textAlign="center">
            <Text color="red.400" fontSize="sm" mb={4}>{error.message}</Text>
            <HStack justify="center" spacing={3}>
              {error.canRetry && (
                <Button size="sm" onClick={retry} bg="gray.800" color="gray.300" _hover={{ bg: 'gray.700' }}>
                  Try again
                </Button>
              )}
              <Button as={RouterLink} to="/app" size="sm" variant="ghost" color="gray.500">
                Back to dashboard
              </Button>
            </HStack>
          </Box>
        ) : (
          <VStack spacing={5} align="stretch">
            <InterviewReport
              evaluation={interview.evaluation}
              overallScore={interview.overallScore}
              transcript={interview.transcript?.length ? interview.transcript : transcript}
            />

            {/* Actions */}
            <HStack spacing={3}>
              <Button
                flex="1"
                onClick={onRestart}
                bg="amber.400"
                color="gray.900"
                fontWeight="600"
                fontSize="sm"
                size="lg"
                borderRadius="xl"
                _hover={{ bg: 'amber.300', transform: 'translateY(-1px)', boxShadow: '0 8px 24px rgba(251,191,36,0.25)' }}
                _active={{ transform: 'translateY(0)' }}
                transition="all 0.2s"
              >
                Start New Session
              </Button>
              <Button
                flex="1"
                onClick={download}
                isLoading={downloading}
                bg="gray.800"
                color="gray.300"
                fontWeight="500"
                fontSize="sm"
                size="lg"
                borderRadius="xl"
                _hover={{ bg: 'gray.700' }}
              >
                Download PDF
              </Button>
            </HStack>
          </VStack>
        )}
      </Box>
    </Box>
  );
}
