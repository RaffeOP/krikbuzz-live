// Counts the chat messages that arrived while the chat was not on screen.
// App.tsx uses it for the number next to "Chat" in the navigation.
// Critical rule: the history that is there when the app opens counts as read. Nobody wants to start
// with "50 unread".
import { useEffect, useState } from 'react';

import type { ChatMessage } from '../api/types';

/** Returns how many messages are new. Always 0 while the chat is on screen. */
export function useUnreadCount(messages: ChatMessage[] | null, isVisible: boolean): number {
  const [lastReadId, setLastReadId] = useState<string | null>(null);
  // '0' is an empty chat. Null means that the history has not been loaded yet.
  const newestId = messages && (messages.at(-1)?.id ?? '0');

  // The first run marks the history as read. After that, only looking at the chat does.
  useEffect(() => {
    if (newestId && (isVisible || lastReadId === null)) setLastReadId(newestId);
  }, [newestId, isVisible, lastReadId]);

  if (!messages || isVisible || lastReadId === null) return 0;
  return messages.filter(({ id }) => Number(id) > Number(lastReadId)).length;
}
