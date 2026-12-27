// Turns speech into text for "Ask the match". The browser does the listening; we only get the
// words. Chrome, Edge and Safari support it, Firefox does not.
// Critical rule: the microphone is only on between a tap on the button and the end of the
// sentence. It is switched off when the panel goes away.
import { useEffect, useRef, useState } from 'react';

// TypeScript does not know this browser feature, so here are the few parts we use.
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  abort: () => void;
}
type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

// Indian English also understands the player names best.
const LANGUAGE = 'en-IN';

const ERROR_MESSAGES: Record<string, string> = {
  'not-allowed': 'The microphone is blocked. Allow it in your browser settings.',
  'no-speech': 'Nothing was heard. Tap the microphone and try again.',
  'audio-capture': 'No microphone was found.',
  network: 'Voice input needs an internet connection.',
};

interface SpeechInputOptions {
  // Called again and again while the fan is speaking, so the words appear as they are said.
  onWords: (text: string) => void;
  // Called once with the whole sentence.
  onSentence: (text: string) => void;
}

/**
 * `toggle` starts listening, or stops it. `error` is a sentence for the fan. Where the browser has
 * no speech recognition, `isSupported` is false and toggle does nothing.
 */
export function useSpeechInput({ onWords, onSentence }: SpeechInputOptions) {
  const { SpeechRecognition, webkitSpeechRecognition } = window as SpeechWindow;
  const Recognition = SpeechRecognition ?? webkitSpeechRecognition;

  const [isListening, setIsListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  useEffect(() => () => recognitionRef.current?.abort(), []);

  function toggle(): void {
    if (!Recognition) return;
    if (isListening) {
      recognitionRef.current?.abort();
      return;
    }

    const recognition = new Recognition();
    recognitionRef.current = recognition;
    recognition.lang = LANGUAGE;
    recognition.interimResults = true;

    recognition.onresult = ({ results }) => {
      const parts = Array.from(results);
      const text = parts.map((part) => part[0]?.transcript ?? '').join('');
      if (parts.at(-1)?.isFinal) onSentence(text);
      else onWords(text);
    };
    recognition.onerror = ({ error: code }) => {
      // "aborted" is what we get when the fan taps the button again to stop.
      if (code !== 'aborted') setError(ERROR_MESSAGES[code] ?? 'Voice input did not work. Please type instead.');
    };
    // Always comes last, after a result as well as after an error.
    recognition.onend = () => setIsListening(false);

    setError(null);
    setIsListening(true);
    recognition.start();
  }

  return { isSupported: Boolean(Recognition), isListening, error, toggle };
}
