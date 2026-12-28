// /app/practice: upload -> ATS result -> live interview -> report (the flow the app started as).
// /app/practice?analysis=<id> reopens a saved analysis, so a past resume can be interviewed on again.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Text, useToast } from '@chakra-ui/react';
import UploadResume from '../components/uploadResume';
import AtsResult from '../components/atsResult';
import Interviewer from '../components/Interviewer';
import Evaluator from '../components/evaluator';
import { AppPage, Card, FullPageSpinner, PageTitle } from '../components/layout';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { C } from '../lib/theme';

export default function Practice() {
  const { user } = useAuth();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const analysisId = params.get('analysis');
  const [screen, setScreen] = useState(analysisId ? 'loading' : 'upload');
  const [atsData, setAtsData] = useState(null);
  const [mode, setMode] = useState(null);
  const [result, setResult] = useState(null); // { interviewId, transcript, durationSeconds }
  const verified = user.emailVerified;

  useEffect(() => {
    if (!analysisId || !verified) return undefined;
    let cancelled = false;
    api(`/api/resume/analyses/${encodeURIComponent(analysisId)}`)
      .then(({ analysis }) => {
        if (cancelled) return;
        if (!analysis?.result?.ats || !analysis?.result?.resume) {
          throw new Error("This analysis can't be reopened. Upload your resume again.");
        }
        setAtsData({ ...analysis.result, job_title: analysis.result.job_title || analysis.jobTitle, analysisId: analysis.id });
        setScreen('ats');
      })
      .catch((err) => {
        if (cancelled) return;
        toast({ status: 'error', title: "Couldn't open that analysis", description: err.message, isClosable: true });
        setScreen('upload');
      });
    return () => {
      cancelled = true;
    };
  }, [analysisId, verified, toast]);

  // each step starts at the top of the page.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen]);

  if (!verified) {
    return (
      <AppPage maxW="720px">
        <PageTitle eyebrow="Practice" title="Verify your email first">
          Resume analysis and interviews unlock once your email is verified, and verifying adds your free interview.
        </PageTitle>
        <Card>
          <Text fontSize="sm" color={C.body}>
            We sent a link to <b>{user.email}</b>. Can't find it? Use <b>Resend email</b> in the banner above.
          </Text>
        </Card>
      </AppPage>
    );
  }

  const handleAnalysisComplete = (data) => {
    setAtsData(data);
    setScreen('ats');
  };

  const handleStartInterview = (chosenMode) => {
    setMode(chosenMode);
    setScreen('interview');
  };

  const handleInterviewEnd = (finished) => {
    setResult(finished);
    setScreen('evaluation');
  };

  const handleRestart = () => {
    setAtsData(null);
    setResult(null);
    setMode(null);
    setScreen('upload');
    if (analysisId) setParams({}, { replace: true });
  };

  return (
    <>
      {screen === 'loading' && <FullPageSpinner />}
      {screen === 'upload' && <UploadResume onAnalysisComplete={handleAnalysisComplete} />}

      {screen === 'ats' && atsData && (
        <AtsResult
          data={atsData}
          credits={user.credits}
          hasGeminiKey={user.hasGeminiKey}
          onStartInterview={handleStartInterview}
        />
      )}

      {screen === 'interview' && atsData && (
        <Interviewer atsData={atsData} mode={mode} onInterviewEnd={handleInterviewEnd} />
      )}

      {screen === 'evaluation' && atsData && result && (
        <Evaluator
          interviewId={result.interviewId}
          transcript={result.transcript}
          durationSeconds={result.durationSeconds}
          atsData={atsData}
          onRestart={handleRestart}
        />
      )}
    </>
  );
}
