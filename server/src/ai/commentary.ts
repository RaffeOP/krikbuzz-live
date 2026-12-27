// Writes one line of commentary for every ball.
// announce.ts starts it in the background after a ball has been saved and sent. The line
// follows in a message of its own, usually about a second later.
//
// Gemini writes the line when it can. When nobody is watching, the AI budget is used up, or
// Gemini is slow, the line comes from the templates below. So every ball gets one.
// Critical rule: the line is written from that single ball only. The writer does not know the
// score, so it cannot get the score wrong.
import { z } from 'zod';

import type { BallRow } from '../cricket/matchStore.js';
import { pool } from '../db/pool.js';
import { plural } from '../lib/plural.js';
import { matchBus } from '../realtime/redisBus.js';
import { isBeingWatched } from '../realtime/viewers.js';
import { askGemini } from './gemini.js';
import { findInventedNumbers } from './grounding.js';

const TIMEOUT_MS = 2500;
const MAX_LINE_LENGTH = 200;

const INSTRUCTIONS = `You are a cricket commentator on live TV. You receive JSON describing one ball.
Write exactly one lively sentence about it, 20 words at most.

Use only what the JSON says. You do not know the match score, a player's total, milestones,
the shot, its direction, the speed, who took a catch, or the mood of the crowd, so do not
mention any of them. runs are off the bat, extras are not. When wicket is true, batsman is out.
Write numbers as digits.`;

// Things our data cannot know: milestones, the kind of shot or delivery, and where the ball
// went. They sound right in commentary, which is why the AI likes to make them up.
const NOT_IN_OUR_DATA = new RegExp(
  '\\b(?:half[- ]century|century|fifty|hundred|hat[- ]?trick|maiden|milestone|crowd' +
    '|driv(?:es?|en|ing)|drove|pull(?:s|ed)|hook(?:s|ed)|sweeps?|swept|flick(?:s|ed)|cuts?|edge[sd]?' +
    '|yorker|bouncer|full toss|covers?|mid[- ]?(?:on|off|wicket)|long[- ](?:on|off)|third man|slips?)\\b',
  'i',
);

const lineSchema = z.object({
  commentary: z.string().trim().min(1).max(MAX_LINE_LENGTH),
});

/** A plain but always correct line. Two versions of the common ones, so it reads less flat. */
export function writeTemplateLine(ball: BallRow): string {
  const { batsman, bowler, runs, extras } = ball;
  const pick = (first: string, second: string) => (ball.seq % 2 === 0 ? first : second);

  if (ball.wicket) {
    switch (ball.wicket_type) {
      case 'caught':
        return `OUT! ${batsman} is caught off the bowling of ${bowler}.`;
      case 'lbw':
        return `OUT! ${bowler} traps ${batsman} lbw.`;
      case 'run_out':
        return `OUT! ${batsman} is run out.`;
      case 'stumped':
        return `OUT! ${batsman} is stumped off ${bowler}.`;
      default:
        return `OUT! ${bowler} bowls ${batsman}.`;
    }
  }

  switch (ball.extra_type) {
    case 'wide':
      return `Wide from ${bowler}, ${plural(extras, 'extra')} to the total.`;
    case 'no_ball':
      return `No-ball from ${bowler}, and ${batsman} takes ${plural(runs, 'run')} off the bat.`;
    case 'bye':
    case 'leg_bye':
      return `${plural(extras, ball.extra_type === 'bye' ? 'bye' : 'leg bye')} off ${bowler}.`;
  }

  if (runs === 6) return pick(`SIX! ${batsman} launches ${bowler}.`, `SIX! ${batsman} takes on ${bowler}.`);
  if (runs === 4) return pick(`FOUR! ${batsman} finds the rope off ${bowler}.`, `FOUR to ${batsman} off ${bowler}.`);
  if (runs === 0) return pick(`${bowler} to ${batsman}, no run.`, `Dot ball from ${bowler} to ${batsman}.`);
  return pick(`${batsman} takes ${plural(runs, 'run')} off ${bowler}.`, `${plural(runs, 'run')} to ${batsman}.`);
}

async function writeAiLine(ball: BallRow): Promise<string | undefined> {
  // Picked field by field, so nothing else can ever slip into what the AI sees.
  const input = {
    innings: ball.innings,
    over_number: ball.over_number,
    ball_in_over: ball.ball_in_over,
    batsman: ball.batsman,
    bowler: ball.bowler,
    non_striker: ball.non_striker,
    runs: ball.runs,
    extras: ball.extras,
    extra_type: ball.extra_type,
    wicket: ball.wicket,
    wicket_type: ball.wicket_type,
  };

  const reply = await askGemini({
    instructions: INSTRUCTIONS,
    input,
    schema: lineSchema,
    temperature: 0.4,
    timeoutMs: TIMEOUT_MS,
    isBackground: true,
  });
  if (!reply) return undefined;

  const { commentary } = reply;
  const isGrounded = findInventedNumbers(commentary, input).length === 0;
  return isGrounded && !NOT_IN_OUR_DATA.test(commentary) ? commentary : undefined;
}

/**
 * Writes the line for one stored ball, saves it and sends it to the fans. They already have
 * the ball and match the line to it by seq. Takes up to 2.5 seconds, so never await this in
 * the path of a live ball. `isRequested` marks a ball an admin asked for: somebody wants to
 * see that one, even if nobody is connected.
 */
export async function addCommentary(
  matchId: string,
  ball: BallRow,
  isRequested = false,
): Promise<void> {
  let commentary: string | undefined;
  if (isRequested || isBeingWatched(matchId)) {
    try {
      commentary = await writeAiLine(ball);
    } catch (err) {
      const problem = err instanceof Error ? err.message : String(err);
      console.warn(`Template commentary for ball ${ball.seq}, Gemini failed:`, problem);
    }
  }
  commentary ??= writeTemplateLine(ball);

  // Save first: a fan who reconnects right after this gets the line with the replayed ball.
  await pool.query('UPDATE balls SET commentary = $3 WHERE match_id = $1 AND seq = $2', [
    matchId,
    ball.seq,
    commentary,
  ]);
  matchBus.publish(matchId, { type: 'commentary', matchId, seq: ball.seq, commentary });
}
