// The rules for a name that other people will see: the name a fan signs up with, and the players
// an admin may name when simulating a ball.
// Critical rule: a name is shown in the chat, the leaderboard and the feed without going through
// chat moderation. So it has to pass the word filter here. The test login for admins is public,
// which means that anyone can reach the simulate route.
import { z } from 'zod';

import { findBlockedContent } from '../ai/blocklist.js';

const MAX_NAME_LENGTH = 50;

export const personNameSchema = z
  .string()
  .trim()
  .min(1, 'Enter a name')
  .max(MAX_NAME_LENGTH)
  // Invisible characters, for example the ones that turn the text around it back to front.
  .refine((name) => !/\p{C}/u.test(name), 'This name has characters that cannot be shown')
  .refine((name) => !findBlockedContent(name), 'Please choose another name');
