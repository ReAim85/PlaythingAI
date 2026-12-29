// components/Interviewer.jsx
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { PAYMENTS_ENABLED } from '../lib/business';
import {
  Box, VStack, HStack, Text, Button, Badge, Avatar, Spinner, SimpleGrid, Textarea, Link, useToast,
} from '@chakra-ui/react';
import { useGeminiLive, buildInterviewerPrompt, buildBankInterviewerPrompt, isBankRole } from '../hooks/useGeminiLive';
import { dsaQuestions, transitionNote, formatProblemDirective } from '../data/dsaQuestions';
import { bankQuestions, bankTransitionNote, formatBankQuestionDirective } from '../data/bankQuestions';
import { api } from '../lib/api';
import { completeInterview, saveInterview, savedInterviews } from '../lib/savedInterviews';
import MicCheck from './micCheck';
import { useAuth } from '../lib/auth';
import { formatClock } from '../lib/format';

// the share of the interview the opening resume chat gets before we switch to coding.
// lower this (for example to 0.05) when you want to test the switch without waiting.
const TRANSITION_AT = 0.4;

// for the last two minutes the clock is red, and karma is told to wrap up.
const LOW_TIME_SECONDS = 120;
const wrapUpNote =
  '[DIRECTOR NOTE - DO NOT READ ALOUD] About two minutes are left. Let the candidate finish, do not start a new topic, then close the interview warmly. [END NOTE]';

// how often the running interview is copied to the browser's storage.
const SAVE_EVERY_MS = 3000;

// the server takes at most 400 transcript entries of at most 4,000 characters each, as { role, text }.
function toServerTranscript(entries) {
  return entries
    .filter((e) => (e.role === 'interviewer' || e.role === 'candidate') && e.text && e.text.trim())
    .map((e) => ({ role: e.role, text: e.text.trim().slice(0, 4000) }))
    .slice(-400);
}

// what happened to the credit when a call never got going (see POST /api/interviews/:id/fail).
function creditMessage(failure) {
  if (failure.mode === 'byok') {
    return failure.dropped
      ? 'No credit was used: this interview ran on your own Gemini key. Check that the key is still valid in Settings.'
      : 'No credit was used: this interview ran on your own Gemini key.';
  }
  if (failure.refunded) return 'Your credit has been returned.';
  if (failure.confirmed) {
    return 'The credit was not returned: refunds for dropped calls work in the first 90 seconds, once a week. If something went wrong on our side, contact us.';
  }
  return "We couldn't confirm whether your credit was returned. Check your balance on the dashboard.";
}

// ── Icons ──────────────────────────────────────────────────────────────────────
const MicIcon = ({ muted }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    {muted ? (
      <>
        <line x1="1" y1="1" x2="23" y2="23"/>
        <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/>
        <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23"/>
        <line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>
      </>
    ) : (
      <>
        <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/>
        <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
        <line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>
      </>
    )}
  </svg>
);

const PhoneOffIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
    <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45c1.12.45 2.3.78 3.53.98a2 2 0 0 1 1.7 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.42 19.42 0 0 1 4.26 13a19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 3.17 2h3a2 2 0 0 1 2 1.72c.2 1.23.53 2.41.98 3.53a2 2 0 0 1-.45 2.11L7.43 10.6a16 16 0 0 0 3.25 2.71z"/>
    <line x1="23" y1="1" x2="1" y2="23"/>
  </svg>
);

// ── Ripple rings that animate outward when Karma is speaking ───────────────────
function SpeakingRipples({ active }) {
  return (
    <Box position="absolute" inset="0" borderRadius="full" pointerEvents="none">
      <style>{`
        @keyframes ripple-out {
          0%   { transform: scale(1);   opacity: 0.5; }
          100% { transform: scale(2.2); opacity: 0;   }
        }
        .ripple-ring {
          position: absolute;
          inset: 0;
          border-radius: 50%;
          border: 2px solid #fbbf24;
          animation: ripple-out 1.6s ease-out infinite;
          opacity: 0;
        }
        .ripple-ring:nth-child(2) { animation-delay: 0.5s; }
        .ripple-ring:nth-child(3) { animation-delay: 1s;   }
      `}</style>
      {active && (
        <>
          <div className="ripple-ring" />
          <div className="ripple-ring" />
          <div className="ripple-ring" />
        </>
      )}
    </Box>
  );
}

// ── Animated waveform bars inside Karma's card ────────────────────────────────
function Waveform({ active }) {
  const heights = [0.4, 0.65, 1, 0.75, 0.9, 0.5, 0.8, 0.45, 0.7, 0.55, 0.95, 0.6];
  return (
    <HStack spacing="3px" h="28px" alignItems="center">
      <style>{`
        @keyframes wave {
          0%, 100% { transform: scaleY(0.3); }
          50%       { transform: scaleY(1);   }
        }
      `}</style>
      {heights.map((h, i) => (
        <Box
          key={i}
          w="3px"
          borderRadius="full"
          bg={active ? 'amber.400' : 'gray.700'}
          transition="background 0.3s"
          style={{
            height: `${h * 28}px`,
            transformOrigin: 'center',
            animation: active ? `wave ${0.8 + (i % 3) * 0.15}s ease-in-out infinite` : 'none',
            animationDelay: `${i * 0.06}s`,
          }}
        />
      ))}
    </HStack>
  );
}

// ── Karma card ────────────────────────────────────────────────────────────────
// the avatar, waveform and the countdown. shown big during the resume chat and again
// (smaller) next to the editor during the coding round, so we keep it in one place.
function KarmaCard({ isLive, isConnecting, isSpeaking, secondsLeft }) {
  const lowTime = secondsLeft <= LOW_TIME_SECONDS;
  return (
    <Box
      className={isLive && isSpeaking ? 'karma-card-speaking' : ''}
      border="1px solid"
      borderColor={isLive && isSpeaking ? 'amber.700' : 'gray.800'}
      borderRadius="2xl"
      overflow="hidden"
      transition="border-color 0.4s ease"
      boxShadow="0 24px 64px rgba(0,0,0,0.6)"
    >
      <Box
        className={isLive && isSpeaking ? 'karma-card-bg-speaking' : 'karma-card-bg-idle'}
        px={6}
        pt={8}
        pb={6}
      >
        <VStack spacing={4}>
          <Box position="relative" w="88px" h="88px">
            <SpeakingRipples active={isLive && isSpeaking} />
            <Avatar
              name="Karma"
              size="xl"
              bg={isLive && isSpeaking ? 'amber.600' : 'gray.700'}
              color="white"
              fontSize="2xl"
              transition="background 0.4s ease"
              position="relative"
              zIndex={1}
            />
          </Box>

          <VStack spacing={1}>
            <Text color="white" fontWeight="600" fontSize="lg"
              sx={{ fontFamily: "'DM Serif Display', serif" }}>
              Karma
            </Text>
            <Text color="gray.500" fontSize="xs">Senior Technical Interviewer</Text>
          </VStack>

          <Box h="36px" display="flex" alignItems="center" justifyContent="center">
            {isConnecting ? (
              <HStack spacing={2}>
                <Spinner size="xs" color="amber.400" />
                <Text fontSize="xs" color="amber.400">Connecting…</Text>
              </HStack>
            ) : isLive ? (
              <Waveform active={isSpeaking} />
            ) : (
              <Text fontSize="xs" color="gray.700">—</Text>
            )}
          </Box>

          {isLive && (
            <Badge
              bg={lowTime ? 'rgba(239,68,68,0.1)' : 'rgba(251,191,36,0.1)'}
              color={lowTime ? 'red.400' : 'amber.400'}
              border="1px solid"
              borderColor={lowTime ? 'rgba(239,68,68,0.3)' : 'rgba(251,191,36,0.2)'}
              fontSize="sm"
              fontWeight="600"
              px={4}
              py={1}
              borderRadius="full"
              fontvariantnumeric="tabular-nums"
              letterSpacing="0.05em"
              title="Time left"
              aria-label={`${formatClock(secondsLeft)} left`}
            >
              {formatClock(secondsLeft)}
            </Badge>
          )}
        </VStack>
      </Box>

      <Box
        h="32px"
        bg={isLive && isSpeaking ? 'rgba(251,191,36,0.08)' : 'gray.950'}
        borderTop="1px solid"
        borderColor={isLive && isSpeaking ? 'rgba(251,191,36,0.15)' : 'gray.800'}
        display="flex"
        alignItems="center"
        justifyContent="center"
        transition="all 0.3s ease"
      >
        <Text
          fontSize="10px"
          fontWeight="600"
          letterSpacing="0.15em"
          textTransform="uppercase"
          color={isLive && isSpeaking ? 'amber.500' : 'gray.500'}
          transition="color 0.3s ease"
        >
          {isLive && isSpeaking ? 'Karma is speaking' : isLive ? 'Listening…' : 'Waiting'}
        </Text>
      </Box>
    </Box>
  );
}

// ── Live controls (end call + mute) ───────────────────────────────────────────
// shown once the call is live, in both the resume and coding layouts.
function LiveControls({ onEnd, muted, onToggleMute }) {
  return (
    <HStack spacing={3}>
      <Button
        flex="1"
        onClick={onEnd}
        bg="red.600"
        color="white"
        fontWeight="600"
        fontSize="sm"
        size="lg"
        borderRadius="xl"
        leftIcon={<PhoneOffIcon />}
        _hover={{ bg: 'red.500' }}
        transition="background 0.2s"
      >
        End Call
      </Button>

      <Button
        w="56px"
        h="48px"
        onClick={onToggleMute}
        bg={muted ? 'red.900' : 'gray.800'}
        color={muted ? 'red.400' : 'gray.400'}
        borderRadius="xl"
        _hover={{ bg: muted ? 'red.800' : 'gray.700' }}
        title={muted ? 'Unmute' : 'Mute'}
        aria-label={muted ? 'Unmute' : 'Mute'}
        transition="all 0.2s"
      >
        <MicIcon muted={muted} />
      </Button>
    </HStack>
  );
}

// in the coding round the controls sit under karma on a big screen, and stay at the bottom of a phone,
// where the problem and the editor would otherwise push them out of sight.
function CallBar({ secondsLeft, ...controls }) {
  return (
    <Box
      position={{ base: 'fixed', lg: 'static' }}
      bottom={0}
      left={0}
      right={0}
      zIndex={110}
      bg={{ base: 'gray.900', lg: 'transparent' }}
      px={{ base: 4, lg: 0 }}
      py={{ base: 3, lg: 0 }}
    >
      <HStack spacing={3}>
        <Text display={{ base: 'block', lg: 'none' }} fontSize="sm" fontWeight="600"
          color={secondsLeft <= LOW_TIME_SECONDS ? 'red.300' : 'amber.300'}>
          {formatClock(secondsLeft)}
        </Text>
        <Box flex="1"><LiveControls {...controls} /></Box>
      </HStack>
    </Box>
  );
}

// mode: 'credit' (spends 1 credit) or 'byok' (runs on the user's own gemini key), chosen on the ats screen.
export default function Interviewer({ atsData, mode, onInterviewEnd }) {
  const {
    startInterview, stopInterview, getAlexTranscript,
    sendDirective, setMicMuted, isSpeaking, status, error, goAway,
  } = useGeminiLive();
  const { user, setUser } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [muted, setMuted] = useState(false);

  // the interview the server created for this call: { interviewId, maxMinutes, mode }.
  const [session, setSession] = useState(null);
  const [secondsLeft, setSecondsLeft] = useState(null);
  // set when the call never got going: what to tell the user about their credit.
  const [failure, setFailure] = useState(null);
  // the server's daily budget for interviews on its own key is used up (503 daily_limit_reached).
  const [limitReached, setLimitReached] = useState(false);
  // an interview that is still running according to the server (409): { id, saved } or null.
  const [running, setRunning] = useState(null);
  const [resolving, setResolving] = useState(false);
  const liveSinceRef = useRef(null);
  const endedRef = useRef(false); // the call is over (ended, timed out, dropped or left)
  const leftRef = useRef(false); // the page was left
  const prevStatusRef = useRef(status);
  const clockSeconds = secondsLeft ?? (session ? session.maxMinutes * 60 : 0);

  const isBank = isBankRole(atsData);
  const questions = isBank ? bankQuestions : dsaQuestions;

  // 'resume' = the opening chat, 'coding' = the dsa/quant round.
  const [phase, setPhase] = useState('resume');
  const [problemIndex, setProblemIndex] = useState(0);
  // one code box per problem, starting from each problem's starter code (dsa only).
  const [codeByProblem, setCodeByProblem] = useState(() => dsaQuestions.map(q => q.starterCode));
  // makes sure the switch to coding only fires one time.
  const transitionedRef = useRef(false);

  const isLive = status === 'live';
  const isConnecting = status === 'connecting';
  const problem = questions[problemIndex];
  const isLastProblem = problemIndex === questions.length - 1;

  useEffect(() => {
    if (!isLive || !session || phase !== 'resume' || transitionedRef.current) return;
    const timer = setTimeout(() => {
      transitionedRef.current = true;
      setPhase('coding');
      setProblemIndex(0);
      if (isBank) {
        sendDirective(
          `${bankTransitionNote}\n${formatBankQuestionDirective(bankQuestions[0], 0, bankQuestions.length)}`,
        );
      } else {
        sendDirective(
          `${transitionNote}\n${formatProblemDirective(dsaQuestions[0], 0, dsaQuestions.length)}`,
        );
      }
    }, session.maxMinutes * 60 * 1000 * TRANSITION_AT);
    return () => clearTimeout(timer);
  }, [isLive, session, phase, sendDirective, isBank]);

  // the hook asks for this once the mic is ready: the server creates the interview (spending the credit
  // in "credit" mode) and hands back the live token and model.
  const createSession = async () => {
    let data;
    try {
      data = await api('/api/interviews', { method: 'POST', body: { analysisId: atsData.analysisId, mode } });
    } catch (err) {
      // no credit is spent here; the hook shows the server's message.
      if (err.code === 'daily_limit_reached') setLimitReached(true);
      if (err.code === 'interview_in_progress') {
        const list = await api('/api/interviews').catch(() => null);
        const open = list?.interviews?.find((iv) => iv.status === 'started');
        if (open) setRunning({ id: open.id, saved: savedInterviews(user.id).find((s) => s.interviewId === open.id) });
      }
      if (err.code === 'no_credits') {
        toast({
          status: 'info',
          title: PAYMENTS_ENABLED ? 'You need a credit for this interview' : "You've used your free interviews",
          description: PAYMENTS_ENABLED
            ? 'Buy a pack, or add your own Gemini key in Settings to practise for free.'
            : 'Add your own Gemini key in Settings to keep practising for free.',
          isClosable: true,
        });
        if (PAYMENTS_ENABLED) navigate('/app/billing', { state: { returnTo: `/app/practice?analysis=${atsData.analysisId}` } });
        else navigate('/app/settings');
      }
      throw err;
    }

    if (leftRef.current) {
      // the page was left while the interview was being created: hand the credit straight back.
      api(`/api/interviews/${data.interviewId}/fail`, { method: 'POST', body: { reason: 'left_page' } }).catch(() => {});
      throw new Error('The interview was cancelled.');
    }
    if (data.user) setUser(data.user);
    setSession({ interviewId: data.interviewId, maxMinutes: Number(data.maxMinutes) || 10, mode: data.mode || mode });
    return { token: data.token, model: data.model };
  };

  const handleStart = () => {
    if (isLive || isConnecting) return;
    endedRef.current = false;
    liveSinceRef.current = null;
    setFailure(null);
    setLimitReached(false);
    setRunning(null);
    setMuted(false);
    setMicMuted(false);
    setSession(null);
    setSecondsLeft(null);
    transitionedRef.current = false;
    setPhase('resume');
    setProblemIndex(0);
    setCodeByProblem(dsaQuestions.map(q => q.starterCode));
    const prompt = isBank ? buildBankInterviewerPrompt(atsData) : buildInterviewerPrompt(atsData);
    startInterview(prompt, createSession);
  };

  // what was said so far, plus any code typed in the coding round, also copied to the browser's storage.
  // the transcript stays empty until the candidate has said something: there is nothing to score before that.
  const snapshot = () => {
    const entries = [...getAlexTranscript()];
    if (!isBank) {
      dsaQuestions.forEach((q, i) => {
        const code = (codeByProblem[i] || '').trim();
        if (code && code !== q.starterCode.trim()) {
          entries.push({
            role: 'candidate',
            text: `[coding round - ${q.title} (${q.difficulty})] my code:\n\`\`\`\n${code}\n\`\`\``,
          });
        }
      });
    }
    const durationSeconds = liveSinceRef.current ? Math.round((Date.now() - liveSinceRef.current) / 1000) : 0;
    const answered = entries.some((e) => e.role === 'candidate');
    const transcript = answered ? toServerTranscript(entries) : [];
    if (answered) {
      saveInterview({ interviewId: session.interviewId, userId: user.id, jobTitle: atsData.job_title, transcript, durationSeconds });
    }
    return { transcript, durationSeconds };
  };

  // stops the call (which commits the last turn) and gathers the transcript.
  const collectTranscript = () => {
    stopInterview();
    return snapshot();
  };

  const toggleMute = () => {
    setMicMuted(!muted);
    setMuted(!muted);
  };

  // the 409 box: score the copy saved in this browser, or end the old interview so a new one can start.
  const resolveRunning = async () => {
    setResolving(true);
    try {
      if (running.saved) {
        await completeInterview(running.saved);
        navigate(`/app/interviews/${running.id}`);
        return;
      }
      const data = await api(`/api/interviews/${running.id}/fail`, { method: 'POST', body: { reason: 'ended_from_new_start' } });
      if (data.user) setUser(data.user);
      setRunning(null);
      handleStart();
    } catch (err) {
      toast({ status: 'error', title: "That didn't work", description: err.message, isClosable: true });
    } finally {
      setResolving(false);
    }
  };

  // tells the server the call never got going; it returns the credit when its rules allow.
  const reportFailure = async (reason, dropped) => {
    let refunded = false;
    let confirmed = true;
    try {
      const data = await api(`/api/interviews/${session.interviewId}/fail`, { method: 'POST', body: { reason } });
      refunded = Boolean(data.refunded);
      if (data.user) setUser(data.user);
    } catch {
      confirmed = false;
    }
    setFailure({ dropped, mode: session.mode, refunded, confirmed });
  };

  // ends the call once: the end button, the last problem, the timer, gemini's goAway, or a dropped
  // connection. anything said is scored (complete); only a call where nothing was said asks for the
  // credit back (fail), because only fail can refund and never once there is a transcript.
  const finish = async (reason) => {
    if (endedRef.current) return;
    endedRef.current = true;
    if (!session) {
      stopInterview();
      return;
    }
    const { transcript, durationSeconds } = collectTranscript();
    if (!transcript.length) {
      await reportFailure(reason === 'dropped' ? 'connection_failed' : 'ended_before_any_speech', reason === 'dropped');
      return;
    }
    if (reason === 'dropped') {
      toast({ status: 'warning', title: 'The connection dropped', description: 'We ended the interview and are scoring everything said so far.', isClosable: true });
    } else if (reason === 'timer') {
      toast({ status: 'info', title: "Time's up", description: `Interviews last up to ${session.maxMinutes} minutes. Scoring your interview.`, isClosable: true });
    } else if (reason === 'goaway') {
      toast({ status: 'info', title: 'The session reached its time limit', description: 'Scoring your interview.', isClosable: true });
    }
    onInterviewEnd({ interviewId: session.interviewId, transcript, durationSeconds });
  };

  const handleEnd = () => finish('user');

  // follow the call: note when it goes live, and treat a close we didn't ask for as the end of the call.
  const onStatusChange = useEffectEvent((prev, next) => {
    if (next === 'live') {
      liveSinceRef.current = Date.now();
      return;
    }
    const wasActive = prev === 'connecting' || prev === 'live';
    if (!wasActive || (next !== 'idle' && next !== 'error')) return;
    if (session && !endedRef.current) finish(goAway ? 'goaway' : 'dropped');
    else if (!session && next === 'error') stopInterview(); // the interview was never created: free the audio
  });

  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = status;
    if (prev !== status) onStatusChange(prev, status);
  }, [status]);

  // gemini ends every live connection after about 10 minutes and warns first: end like "time's up".
  const onGoAway = useEffectEvent(() => finish('goaway'));

  useEffect(() => {
    if (goAway) onGoAway();
  }, [goAway]);

  // the countdown from the server's maxMinutes; the call ends by itself at zero.
  const onTimeUp = useEffectEvent(() => finish('timer'));

  const onLowTime = useEffectEvent(() => {
    sendDirective(wrapUpNote);
    toast({ status: 'warning', title: 'Two minutes left', description: 'Karma will start wrapping up.', isClosable: true });
  });

  useEffect(() => {
    if (!isLive || !session) return undefined;
    const endAt = Date.now() + session.maxMinutes * 60 * 1000;
    let warned = false;
    const timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((endAt - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left <= LOW_TIME_SECONDS && !warned) {
        warned = true;
        onLowTime();
      }
      if (left === 0) {
        clearInterval(timer);
        onTimeUp();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [isLive, session]);

  // keep a copy of the call in the browser, so a reload or a crash doesn't lose it.
  const onSave = useEffectEvent(() => snapshot());

  useEffect(() => {
    if (!isLive || !session) return undefined;
    const timer = setInterval(() => onSave(), SAVE_EVERY_MS);
    return () => clearInterval(timer);
  }, [isLive, session]);

  // ask before a reload or a closed tab ends a live interview.
  useEffect(() => {
    if (!isLive) return undefined;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isLive]);

  // leaving the page mid-interview stops the call and saves what was said, so the report still shows
  // up in the history (or the credit comes back if nothing was said).
  const onLeave = useEffectEvent(() => {
    leftRef.current = true;
    if (!session || endedRef.current) {
      stopInterview();
      return;
    }
    endedRef.current = true;
    const { transcript, durationSeconds } = collectTranscript();
    const { interviewId } = session;
    const request = transcript.length
      ? completeInterview({ interviewId, transcript, durationSeconds })
      : api(`/api/interviews/${interviewId}/fail`, { method: 'POST', body: { reason: 'left_page' } });
    request.catch(() => {});
  });

  useEffect(() => {
    leftRef.current = false; // (re)mounted; StrictMode mounts twice in development
    return () => onLeave();
  }, []);

  const handleNextProblem = () => {
    const next = problemIndex + 1;
    if (next < questions.length) {
      setProblemIndex(next);
      if (isBank) {
        sendDirective(formatBankQuestionDirective(bankQuestions[next], next, bankQuestions.length));
      } else {
        sendDirective(formatProblemDirective(dsaQuestions[next], next, dsaQuestions.length));
      }
    } else {
      handleEnd();
    }
  };

  // keeps the code box for the current problem in sync as the candidate types.
  const handleCodeChange = (value) => {
    setCodeByProblem(prev => {
      const copy = [...prev];
      copy[problemIndex] = value;
      return copy;
    });
  };

  // pressing tab inside the editor should add spaces instead of leaving the box.
  const handleEditorKeyDown = (e) => {
    if (e.key !== 'Tab') return;
    e.preventDefault();
    const el = e.target;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const value = el.value;
    handleCodeChange(value.slice(0, start) + '  ' + value.slice(end));
    requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = start + 2; });
  };

  const showCoding = phase === 'coding' && isLive;

  return (
    <Box minH="100vh" sx={{ fontFamily: "'DM Sans', sans-serif" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@300;400;500;600&family=DM+Serif+Display&family=JetBrains+Mono:wght@400;500&display=swap');

        @keyframes card-pulse {
          0%, 100% { box-shadow: 0 0 0 0 rgba(251,191,36,0), 0 24px 64px rgba(0,0,0,0.6); }
          50%       { box-shadow: 0 0 40px 8px rgba(251,191,36,0.15), 0 24px 64px rgba(0,0,0,0.6); }
        }
        .karma-card-speaking {
          animation: card-pulse 1.6s ease-in-out infinite;
        }
        @keyframes bg-shimmer {
          0%   { background-position: 0% 50%; }
          50%  { background-position: 100% 50%; }
          100% { background-position: 0% 50%; }
        }
        .karma-card-bg-speaking {
          background: linear-gradient(135deg, #1a1f2e 0%, #1f2937 40%, #1a1a0f 70%, #1f2937 100%);
          background-size: 300% 300%;
          animation: bg-shimmer 2s ease infinite;
        }
        .karma-card-bg-idle {
          background: #111827;
          transition: background 0.6s ease;
        }
      `}</style>

      {showCoding && isBank ? (
        // ── Bank quant round: question + hints on the left, Karma on the right ──
        <Box p={6} pb={{ base: '110px', lg: 6 }}>
          <SimpleGrid columns={{ base: 1, lg: 2 }} spacing={5} maxW="1100px" mx="auto">
            <VStack align="stretch" spacing={4}>
              <HStack>
                <Badge
                  bg="rgba(251,191,36,0.1)" color="amber.700"
                  border="1px solid" borderColor="rgba(251,191,36,0.2)"
                  borderRadius="full" px={3} py={1} fontSize="xs"
                >
                  {problem.difficulty}
                </Badge>
                <Text color="amber.700" fontSize="lg"
                  sx={{ fontFamily: "'DM Serif Display', serif" }}>
                  {problem.title}
                </Text>
                <Badge ml="auto" bg="gray.800" color="gray.400" borderRadius="full" px={3} py={1} fontSize="xs">
                  Question {problemIndex + 1} / {bankQuestions.length}
                </Badge>
              </HStack>

              <Box bg="gray.900" border="1px solid" borderColor="gray.800" borderRadius="2xl" p={5}>
                <Text color="gray.300" fontSize="sm" lineHeight="1.7">{problem.question}</Text>

                {problem.hints && problem.hints.length > 0 && (
                  <>
                    <Text color="amber.400" fontSize="xs" fontWeight="600" textTransform="uppercase"
                      letterSpacing="0.1em" mt={4} mb={2}>Hints</Text>
                    <VStack align="stretch" spacing={1}>
                      {problem.hints.map((h, i) => (
                        <Text key={i} color="gray.500" fontSize="xs">• {h}</Text>
                      ))}
                    </VStack>
                  </>
                )}
              </Box>

              <Box bg="gray.900" border="1px solid" borderColor="gray.800" borderRadius="2xl" p={5}>
                <Text color="gray.500" fontSize="xs" textAlign="center" lineHeight="1.6">
                  Solve this verbally — explain your approach and reasoning to Karma step by step
                </Text>
              </Box>

              <Button
                onClick={handleNextProblem}
                isDisabled={isSpeaking}
                w="full"
                bg="amber.400"
                color="gray.900"
                fontWeight="600"
                fontSize="sm"
                size="lg"
                borderRadius="xl"
                _hover={{ bg: 'amber.300' }}
                _disabled={{ bg: 'gray.800', color: 'gray.600', cursor: 'not-allowed' }}
                transition="all 0.2s"
              >
                {isLastProblem ? 'Finish & Evaluate' : 'Next Question'}
              </Button>
              <Text fontSize="xs" color="gray.700" textAlign="center">
                {isSpeaking ? 'Let Karma finish before moving on…' : 'Think out loud — walk through your reasoning'}
              </Text>
            </VStack>

            <VStack align="stretch" spacing={4}>
              <KarmaCard
                isLive={isLive}
                isConnecting={isConnecting}
                isSpeaking={isSpeaking}
                secondsLeft={clockSeconds}
              />
              {error && (
                <Box bg="rgba(239,68,68,0.08)" border="1px solid" borderColor="red.900"
                  borderRadius="xl" px={4} py={3}>
                  <Text fontSize="xs" color="red.400">{error}</Text>
                </Box>
              )}
              <CallBar secondsLeft={clockSeconds} onEnd={handleEnd} muted={muted} onToggleMute={toggleMute} />
            </VStack>
          </SimpleGrid>
        </Box>
      ) : showCoding ? (
        // ── Coding round: problem + editor on the left, Karma on the right ──────
        <Box p={6} pb={{ base: '110px', lg: 6 }}>
          <SimpleGrid columns={{ base: 1, lg: 2 }} spacing={5} maxW="1100px" mx="auto">
            {/* left: the problem and the code editor */}
            <VStack align="stretch" spacing={4}>
              <HStack>
                <Badge
                  bg="rgba(251,191,36,0.1)" color="amber.700"
                  border="1px solid" borderColor="rgba(251,191,36,0.2)"
                  borderRadius="full" px={3} py={1} fontSize="xs"
                >
                  {problem.difficulty}
                </Badge>
                <Text color="amber.700" fontSize="lg"
                  sx={{ fontFamily: "'DM Serif Display', serif" }}>
                  {problem.title}
                </Text>
                <Badge ml="auto" bg="gray.800" color="gray.400" borderRadius="full" px={3} py={1} fontSize="xs">
                  Problem {problemIndex + 1} / {dsaQuestions.length}
                </Badge>
              </HStack>

              <Box bg="gray.900" border="1px solid" borderColor="gray.800" borderRadius="2xl" p={5}>
                <Text color="gray.300" fontSize="sm" lineHeight="1.7">{problem.description}</Text>

                <Text color="amber.400" fontSize="xs" fontWeight="600" textTransform="uppercase"
                  letterSpacing="0.1em" mt={4} mb={2}>Examples</Text>
                <VStack align="stretch" spacing={2}>
                  {problem.examples.map((ex, i) => (
                    <Box key={i} bg="gray.950" borderRadius="lg" px={3} py={2}>
                      <Text color="gray.400" fontSize="xs" sx={{ fontFamily: "'JetBrains Mono', monospace" }}>
                        in: {ex.input}
                      </Text>
                      <Text color="gray.300" fontSize="xs" sx={{ fontFamily: "'JetBrains Mono', monospace" }}>
                        out: {ex.output}
                      </Text>
                    </Box>
                  ))}
                </VStack>

                <Text color="amber.400" fontSize="xs" fontWeight="600" textTransform="uppercase"
                  letterSpacing="0.1em" mt={4} mb={2}>Constraints</Text>
                <VStack align="stretch" spacing={1}>
                  {problem.constraints.map((c, i) => (
                    <Text key={i} color="gray.500" fontSize="xs">• {c}</Text>
                  ))}
                </VStack>
              </Box>

              <Textarea
                value={codeByProblem[problemIndex]}
                onChange={(e) => handleCodeChange(e.target.value)}
                onKeyDown={handleEditorKeyDown}
                spellCheck={false}
                placeholder="write your solution here"
                minH="260px"
                bg="gray.900"
                color="gray.100"
                border="1px solid"
                borderColor="gray.800"
                borderRadius="2xl"
                p={4}
                fontSize="sm"
                resize="vertical"
                whiteSpace="pre"
                _focus={{ borderColor: 'amber.600', boxShadow: 'none' }}
                sx={{ fontFamily: "'JetBrains Mono', monospace", tabSize: 2 }}
              />

              <Button
                onClick={handleNextProblem}
                isDisabled={isSpeaking}
                w="full"
                bg="amber.400"
                color="gray.900"
                fontWeight="600"
                fontSize="sm"
                size="lg"
                borderRadius="xl"
                _hover={{ bg: 'amber.300' }}
                _disabled={{ bg: 'gray.800', color: 'gray.600', cursor: 'not-allowed' }}
                transition="all 0.2s"
              >
                {isLastProblem ? 'Finish & Evaluate' : 'Next Problem'}
              </Button>
              <Text fontSize="xs" color="gray.700" textAlign="center">
                {isSpeaking ? 'Let Karma finish before moving on…' : 'Talk through your approach as you code'}
              </Text>
            </VStack>

            {/* right: Karma and the end call button */}
            <VStack align="stretch" spacing={4}>
              <KarmaCard
                isLive={isLive}
                isConnecting={isConnecting}
                isSpeaking={isSpeaking}
                secondsLeft={clockSeconds}
              />
              {error && (
                <Box bg="rgba(239,68,68,0.08)" border="1px solid" borderColor="red.900"
                  borderRadius="xl" px={4} py={3}>
                  <Text fontSize="xs" color="red.400">{error}</Text>
                </Box>
              )}
              <CallBar secondsLeft={clockSeconds} onEnd={handleEnd} muted={muted} onToggleMute={toggleMute} />
            </VStack>
          </SimpleGrid>
        </Box>
      ) : (
        // ── Resume chat: the single centered card ──────────────────────────────
        <Box minH="100vh" display="flex" alignItems="center" justifyContent="center" p={6}>
          <Box w="full" maxW="400px">
            <VStack spacing={0} mb={8} align="center">
              <Text fontSize="xs" fontWeight="600" letterSpacing="0.2em" color="amber.700"
                textTransform="uppercase">Live Interview</Text>
              <Text fontSize="xl" color="amber.700" mt={1}
                sx={{ fontFamily: "'DM Serif Display', serif" }}>
                {atsData.resume?.name}
              </Text>
              <Text fontSize="sm" color="gray.500">{atsData.job_title}</Text>
            </VStack>

            <Box mb={5}>
              <KarmaCard
                isLive={isLive}
                isConnecting={isConnecting}
                isSpeaking={isSpeaking}
                secondsLeft={clockSeconds}
              />
            </Box>

            {error && (
              <Box bg="rgba(239,68,68,0.08)" border="1px solid" borderColor="red.900"
                borderRadius="xl" px={4} py={3} mb={4}>
                <Text fontSize="xs" color="red.400">{error}</Text>
              </Box>
            )}

            {limitReached && !user?.hasGeminiKey && (
              <Text fontSize="xs" color="gray.500" mt={-2} mb={4}>
                You can keep practising on your own Gemini key, free:{' '}
                <Link as={RouterLink} to="/app/settings" textDecoration="underline">add it in Settings</Link>.
              </Text>
            )}

            {failure && (
              <Box bg="rgba(239,68,68,0.06)" border="1px solid" borderColor="red.200"
                borderRadius="xl" px={4} py={3} mb={4} role="alert">
                <Text fontSize="sm" fontWeight="600" color="red.500" mb={1}>
                  {failure.dropped ? "We couldn't connect you to Karma." : 'Nothing was recorded, so there is nothing to evaluate.'}
                </Text>
                <Text fontSize="sm" color="gray.600">
                  {creditMessage(failure)}{' '}
                  {failure.mode === 'credit' && failure.confirmed && !failure.refunded && (
                    <Link as={RouterLink} to="/contact" textDecoration="underline">Contact us</Link>
                  )}
                </Text>
              </Box>
            )}

            {running && (
              <Box bg="#fffbeb" border="1px solid" borderColor="#fde68a" borderRadius="xl" px={4} py={3} mb={4}>
                <Text fontSize="sm" color="#92400e" mb={3}>
                  {running.saved
                    ? 'Your last interview was cut off. We kept what you said, so you can still get its report.'
                    : 'Your last interview is still open. End it to start a new one.'}
                </Text>
                <Button size="sm" onClick={resolveRunning} isLoading={resolving}>
                  {running.saved ? 'Get my report' : 'End it and start a new one'}
                </Button>
              </Box>
            )}

            {!isLive && !isConnecting ? (
              <>
                <MicCheck />
                <Button
                  onClick={handleStart}
                  w="full"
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
                  {failure ? 'Try Again' : 'Start Interview'}
                </Button>
                <Text fontSize="xs" color="gray.500" textAlign="center" mt={3}>
                  {mode === 'byok'
                    ? 'Runs on your own Gemini key, so no credit is used.'
                    : `Uses 1 of your ${user.credits} ${user.credits === 1 ? 'credit' : 'credits'}.`}{' '}
                  {user.interviewMinutes && `Up to ${user.interviewMinutes[mode]} minutes. `}
                  Allow the microphone when asked, and use headphones if you can. The interview ends by itself when the time is up.
                </Text>
                {!isBank && (
                  <Text display={{ base: 'block', md: 'none' }} fontSize="xs" color="gray.500" textAlign="center" mt={2}>
                    There is a short coding round: it works best with a keyboard.
                  </Text>
                )}
              </>
            ) : isConnecting ? (
              <Button w="full" bg="gray.800" color="gray.500" size="lg" borderRadius="xl" isDisabled>
                <Spinner size="xs" mr={2} /> Connecting…
              </Button>
            ) : (
              <LiveControls onEnd={handleEnd} muted={muted} onToggleMute={toggleMute} />
            )}

            {isLive && (
              <Text fontSize="xs" color="gray.700" textAlign="center" mt={4}>
                Speak naturally — Karma is listening
              </Text>
            )}
          </Box>
        </Box>
      )}
    </Box>
  );
}
