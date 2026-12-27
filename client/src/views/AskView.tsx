// "Ask the match": type or speak a question and get an answer from the stored match data.
//
// The small umpire plays along, with the real signals: he draws a square in the air while the
// question is with the "third umpire", and signals dead ball if the data has no answer.
// Critical rule: the answer is shown exactly as the server sent it. The server has checked it
// against the data, and it also decides when a question cannot be answered.
import { ArrowUp, Mic } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { getErrorMessage, request } from '../api/client';
import { useSpeechInput } from '../hooks/useSpeechInput';
import { SignalIcon } from '../stage/SignalIcon';
import { MAIN_BUTTON } from '../ui/buttons';

const MAX_LENGTH = 400;

// The last one cannot be answered from match data. It is here to show that the app says so
// instead of making something up.
const STARTERS = ['Who is the top scorer?', 'What is the run rate?', 'What is the weather in Mumbai?'];

// The sentence the server uses when it refuses (server/src/ai/fallbackAnswers.ts).
const REFUSAL = 'does not include that information';

interface Exchange {
  id: number;
  question: string;
  // Null while waiting for the server.
  answer: string | null;
  hasFailed: boolean;
}

function Answer({ answer, hasFailed }: Pick<Exchange, 'answer' | 'hasFailed'>) {
  if (answer === null) {
    return (
      <p className="flex items-center gap-3 text-ink-soft" role="status">
        <SignalIcon signal="review" className="size-10" />
        With the third umpire
      </p>
    );
  }
  if (hasFailed) return <p className="text-xl font-medium text-alarm">{answer}</p>;
  return (
    <div className="flex items-start gap-3">
      {answer.includes(REFUSAL) ? <SignalIcon signal="dead_ball" className="size-10" /> : null}
      <p className="max-w-[34ch] text-2xl leading-snug font-semibold text-pretty">{answer}</p>
    </div>
  );
}

/** A list of questions and answers with an input below. One question at a time. */
export function AskView({ matchId }: { matchId: string }) {
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [text, setText] = useState('');
  const threadRef = useRef<HTMLDivElement>(null);
  const isWaiting = exchanges.at(-1)?.answer === null;

  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight });
  }, [exchanges]);

  async function ask(question: string): Promise<void> {
    if (!question.trim() || isWaiting) return;
    const id = Date.now();
    setText('');
    setExchanges((earlier) => [...earlier, { id, question, answer: null, hasFailed: false }]);

    const finish = (answer: string, hasFailed: boolean) =>
      setExchanges((all) =>
        all.map((exchange) => (exchange.id === id ? { ...exchange, answer, hasFailed } : exchange)),
      );
    try {
      const { answer } = await request<{ answer: string }>(`/matches/${matchId}/ask`, { body: { question } });
      finish(answer, false);
    } catch (err) {
      finish(getErrorMessage(err), true);
    }
  }

  const speech = useSpeechInput({ onWords: setText, onSentence: (question) => void ask(question) });

  function submit(event: FormEvent): void {
    event.preventDefault();
    void ask(text);
  }

  const micLabel = speech.isListening ? 'Stop listening' : 'Ask with your voice';
  return (
    <div className="flex h-full flex-col">
      <div
        ref={threadRef}
        role="log"
        aria-label="Questions and answers"
        aria-busy={isWaiting}
        tabIndex={0}
        className="relative min-h-0 flex-1 space-y-8 overflow-y-auto -outline-offset-4"
      >
        <div>
          <h2 className="text-3xl leading-tight font-semibold">Ask the match</h2>
          <p className="mt-1.5 max-w-[52ch] text-ink-soft">
            About runs, wickets, overs or players. The answers come only from the balls of this
            match, and if those cannot tell, you are told so.
          </p>
          <ul aria-label="Example questions" className="mt-3">
            {STARTERS.map((question) => (
              <li key={question}>
                <button
                  type="button"
                  onClick={() => void ask(question)}
                  disabled={isWaiting}
                  className="min-h-11 text-left font-medium underline decoration-rule decoration-2 underline-offset-4 transition-colors duration-150 hover:decoration-ink disabled:text-ink-soft"
                >
                  {question}
                </button>
              </li>
            ))}
          </ul>
        </div>
        {exchanges.map(({ id, question, answer, hasFailed }) => (
          <div key={id} className="space-y-2">
            <p className="wrap-anywhere text-ink-soft">{question}</p>
            <Answer answer={answer} hasFailed={hasFailed} />
          </div>
        ))}
      </div>

      <div className="shrink-0 pt-3 pb-4">
        {speech.error ? <p role="alert" className="py-2 font-medium text-alarm">{speech.error}</p> : null}
        <form onSubmit={submit} className="flex gap-2">
          <label htmlFor="ask-text" className="sr-only">Your question about the match</label>
          <input
            id="ask-text"
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={MAX_LENGTH}
            placeholder={speech.isListening ? 'Listening' : 'Your question'}
            autoComplete="off"
            enterKeyHint="send"
            className="min-h-12 min-w-0 flex-1 rounded-lg border border-ink-soft bg-chalk px-3 text-base placeholder:text-ink-soft"
          />
          <button
            type="button"
            onClick={speech.toggle}
            disabled={!speech.isSupported || isWaiting}
            aria-pressed={speech.isListening}
            aria-label={micLabel}
            title={speech.isSupported ? micLabel : 'This browser does not support voice input. Try Chrome or Safari.'}
            className="grid size-12 shrink-0 place-items-center rounded-lg bg-wash transition-colors duration-150 hover:bg-rule disabled:text-ink-soft aria-pressed:bg-cherry"
          >
            <Mic size={22} strokeWidth={2} aria-hidden="true" />
          </button>
          <button type="submit" aria-label="Ask" disabled={isWaiting || !text.trim()} className={`${MAIN_BUTTON} size-12 px-0`}>
            <ArrowUp size={22} strokeWidth={2} aria-hidden="true" />
          </button>
        </form>
      </div>
    </div>
  );
}
