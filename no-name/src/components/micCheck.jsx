// components/micCheck.jsx
// a small level meter, so people find out their mic is silent before they spend a credit.
import { useEffect, useRef, useState } from 'react';
import { Box, Button, Text } from '@chakra-ui/react';

export default function MicCheck() {
  const [level, setLevel] = useState(null); // 0 to 100, null while the test is off
  const [error, setError] = useState(null);
  const stopRef = useRef(null);

  useEffect(() => () => stopRef.current?.(), []);

  const start = async () => {
    setError(null);
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setError('Your browser is blocking the microphone. Click the icon next to the address bar, allow it, then try again.');
      return;
    }
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const timer = setInterval(() => {
      analyser.getByteTimeDomainData(samples);
      const peak = Math.max(...samples.map((s) => Math.abs(s - 128))); // 128 is silence
      setLevel(Math.min(100, Math.round(peak * 2)));
    }, 100);
    stopRef.current = () => {
      clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      context.close();
      stopRef.current = null;
    };
    setLevel(0);
  };

  const stop = () => {
    stopRef.current?.();
    setLevel(null);
  };

  return (
    <Box mb={4} textAlign="center">
      <Button size="sm" variant="outline" onClick={level === null ? start : stop}>
        {level === null ? 'Test your microphone' : 'Stop the test'}
      </Button>
      {level !== null && (
        <>
          <Box h="8px" bg="gray.200" borderRadius="full" overflow="hidden" mt={3}>
            <Box h="full" w={`${level}%`} bg="green.500" transition="width 0.1s" />
          </Box>
          <Text fontSize="xs" color="gray.600" mt={2}>Say something: the bar should move.</Text>
        </>
      )}
      {error && <Text fontSize="xs" color="red.500" mt={2}>{error}</Text>}
    </Box>
  );
}
