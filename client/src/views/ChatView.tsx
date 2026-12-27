// The fan chat. New messages arrive over the live connection; sending goes through the API.
// App.tsx keeps it on the page while another view is open, so a half-written message stays.
// Critical rule: a message that was refused comes back into the input box. Whether it was blocked by
// moderation (422) or sent too fast (429), the fan can change it or wait and send it again.
import { ArrowUp } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { ApiError, getErrorMessage } from '../api/client';
import type { ChatMessage } from '../api/types';
import { useCountdown } from '../hooks/useCountdown';
import type { SessionControls } from '../hooks/useSession';
import { MAIN_BUTTON } from '../ui/buttons';
import { EmptyNote, ErrorNote, LoadingLines } from '../ui/Notes';

const MAX_LENGTH = 300;

// Within this distance from the end, the fan is reading along and wants to see new messages.
const NEAR_END_PX = 120;

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

interface ChatViewProps {
  matchId: string;
  // Null while loading. Oldest first.
  messages: ChatMessage[] | null;
  hasLoadError: boolean;
  onRetryLoad: () => void;
  // A hidden list has no height and cannot scroll, so we do it once it is on screen.
  isVisible: boolean;
  session: SessionControls;
  onLogIn: () => void;
}

function Message({ message, isOwn }: { message: ChatMessage; isOwn: boolean }) {
  return (
    <li className={`rounded-lg px-3 py-2 ${isOwn ? 'bg-side' : ''}`}>
      <p className="flex items-baseline justify-between gap-3">
        <strong className="truncate font-semibold">{isOwn ? 'You' : message.user_name}</strong>
        <time dateTime={message.created_at} className={`figures shrink-0 text-base ${isOwn ? '' : 'text-ink-soft'}`}>
          {timeFormat.format(new Date(message.created_at))}
        </time>
      </p>
      {/* "auto" finds the direction of the text by itself, and keeps characters that turn text
          around from affecting anything outside this line. */}
      <p dir="auto" className="max-w-[60ch] wrap-anywhere">{message.text}</p>
    </li>
  );
}

/** Visitors can read. The input appears after a login. */
export function ChatView(props: ChatViewProps) {
  const { matchId, messages, hasLoadError, onRetryLoad, isVisible, session, onLogIn } = props;
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [secondsLeft, startCountdown] = useCountdown();
  const listRef = useRef<HTMLDivElement>(null);
  const isNearEndRef = useRef(true);

  // Follow the conversation, but only if the fan was at the end already (or just opened it).
  // Someone who scrolled up to read must not be pulled back down by the next message.
  useEffect(() => {
    const list = listRef.current;
    if (list && isNearEndRef.current) list.scrollTo({ top: list.scrollHeight });
  }, [messages, isVisible]);

  function rememberPosition(): void {
    const list = listRef.current;
    // Hiding the list also fires a scroll event, with a height of 0. That says nothing.
    if (!list || list.clientHeight === 0) return;
    isNearEndRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_END_PX;
  }

  async function sendMessage(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!text.trim()) return;
    setIsSending(true);
    setError(null);
    // Emptied right away and not when the answer comes. By then the fan may already be typing the
    // next message, and that one would be lost.
    setText('');
    try {
      await session.callApi(`/matches/${matchId}/chat`, { text });
      // The message itself comes back over the live connection, like everyone else's.
      isNearEndRef.current = true;
    } catch (err) {
      setText((typedMeanwhile) => typedMeanwhile || text);
      if (err instanceof ApiError && err.retryAfterMs) startCountdown(err.retryAfterMs);
      else setError(getErrorMessage(err));
    } finally {
      setIsSending(false);
    }
  }

  return (
    <div className="flex h-full flex-col">
      <h2 className="shrink-0 pb-3 text-3xl leading-tight font-semibold short:hidden">Fan chat</h2>
      <div
        ref={listRef}
        onScroll={rememberPosition}
        role="log"
        aria-label="Chat messages"
        tabIndex={0}
        className="relative min-h-0 flex-1 overflow-y-auto -outline-offset-4"
      >
        {/* The conversation starts at the bottom, next to the box where the fan types. */}
        <div className="flex min-h-full flex-col justify-end">
          {!messages && hasLoadError ? <ErrorNote message="The chat could not be loaded." onRetry={onRetryLoad} /> : null}
          {!messages && !hasLoadError ? <LoadingLines count={6} label="Loading the chat" /> : null}
          {messages?.length === 0 ? <EmptyNote>Nobody has said anything yet. Be the first voice from the stands.</EmptyNote> : null}
          <ul className="space-y-1">
            {messages?.map((message) => (
              <Message key={message.id} message={message} isOwn={message.user_id === session.user?.id} />
            ))}
          </ul>
        </div>
      </div>

      <div className="shrink-0 space-y-3 pt-3 pb-4">
        {secondsLeft > 0 ? (
          <p role="status" className="rounded-lg bg-wash px-4 py-2.5">
            Five messages in ten seconds is the limit. The next one can go out in{' '}
            <strong className="figures">{secondsLeft === 1 ? '1 second' : `${secondsLeft} seconds`}</strong>.
          </p>
        ) : null}
        {error ? <ErrorNote message={error} /> : null}

        {session.user ? (
          <form onSubmit={sendMessage} className="flex gap-2">
            <label htmlFor="chat-text" className="sr-only">Your message</label>
            <input
              id="chat-text"
              value={text}
              onChange={(event) => setText(event.target.value)}
              maxLength={MAX_LENGTH}
              placeholder="Say something"
              autoComplete="off"
              enterKeyHint="send"
              className="min-h-12 min-w-0 flex-1 rounded-lg border border-ink-soft bg-chalk px-3 text-base placeholder:text-ink-soft"
            />
            <button
              type="submit"
              aria-label="Send message"
              disabled={isSending || secondsLeft > 0 || !text.trim()}
              className={`${MAIN_BUTTON} size-12 px-0`}
            >
              <ArrowUp size={22} strokeWidth={2} aria-hidden="true" />
            </button>
          </form>
        ) : (
          <button type="button" onClick={onLogIn} className={`${MAIN_BUTTON} w-full sm:w-auto`}>
            Log in to chat
          </button>
        )}
      </div>
    </div>
  );
}

