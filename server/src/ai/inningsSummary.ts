// Sums up an innings in 3 highlights once it is over.
// announce.ts starts it in the background after the last ball of an innings.
// Critical rule: like every AI text here, the highlights may only contain numbers from the
// stored balls. If one of the three has a number we do not know, we use our own three.
import { z } from 'zod';

import type { BallRow, MatchRow } from '../cricket/matchStore.js';
import { pool } from '../db/pool.js';
import { plural } from '../lib/plural.js';
import type { InningsSummary } from '../realtime/events.js';
import { matchBus } from '../realtime/redisBus.js';
import { isBeingWatched } from '../realtime/viewers.js';
import { askGemini } from './gemini.js';
import { findInventedNumbers } from './grounding.js';
import { buildInningsFacts, type InningsFacts } from './matchFacts.js';

const TIMEOUT_MS = 5000;
const HIGHLIGHT_COUNT = 3;
const MAX_HIGHLIGHT_LENGTH = 160;

const INSTRUCTIONS = `You receive JSON with the facts of one finished cricket innings.
Write exactly 3 highlights for fans, each one short sentence: the story of the total, the best
batting, and the best bowling or the turning point.

Use only numbers, players and events from the JSON. All totals are already worked out: copy
them and do not calculate new ones. Do not mention shots, crowd, weather or anything else the
JSON does not contain. Write numbers as digits. target is what the batting side was chasing;
null means they batted first.`;

const summarySchema = z.object({
  highlights: z.array(z.string().trim().min(1).max(MAX_HIGHLIGHT_LENGTH)).length(HIGHLIGHT_COUNT),
});

function writePlainHighlights(facts: InningsFacts): string[] {
  const { battingTeam, bowlingTeam, runs, wickets, overs, runRate, topScorer } = facts;
  const { topWicketTaker } = facts;

  return [
    `${battingTeam} finished on ${runs}/${wickets} in ${overs} overs, a run rate of ${runRate}.`,
    topScorer
      ? `${topScorer.name} led the batting with ${plural(topScorer.runs, 'run')} from ${plural(topScorer.ballsFaced, 'ball')}.`
      : `Nobody got going with the bat for ${battingTeam}.`,
    topWicketTaker
      ? `${topWicketTaker.name} was the pick of the bowlers with figures of ${topWicketTaker.wickets}/${topWicketTaker.runsConceded}.`
      : `No ${bowlingTeam} bowler took a wicket.`,
  ];
}

async function writeAiHighlights(facts: InningsFacts): Promise<string[] | undefined> {
  const reply = await askGemini({
    instructions: INSTRUCTIONS,
    input: facts,
    schema: summarySchema,
    temperature: 0.3,
    timeoutMs: TIMEOUT_MS,
  });
  if (!reply) return undefined;
  const isGrounded = findInventedNumbers(reply.highlights.join(' '), facts).length === 0;
  return isGrounded ? reply.highlights : undefined;
}

/**
 * Writes, saves and sends the summary of a finished innings. `gameBalls` holds all balls of
 * the game so far. Takes up to 5 seconds, so it must run in the background.
 *
 * The summary is stored with the match and comes back in GET /api/matches. The next ball is
 * bowled right away, so a fan who opens the app a minute later should still find it.
 */
export async function summariseInnings(
  match: MatchRow,
  gameBalls: BallRow[],
  innings: number,
): Promise<void> {
  const facts = buildInningsFacts(match, gameBalls, innings);

  let highlights: string[] | undefined;
  // Nearly 600 innings end every day, more than the whole daily quota. So here, too, the AI
  // is only asked when somebody is there to read it.
  if (isBeingWatched(match.id)) {
    try {
      highlights = await writeAiHighlights(facts);
    } catch (err) {
      const problem = err instanceof Error ? err.message : String(err);
      console.warn('Plain innings summary, Gemini failed:', problem);
    }
  }

  const summary: InningsSummary = {
    innings,
    battingTeam: facts.battingTeam,
    highlights: highlights ?? writePlainHighlights(facts),
  };
  await pool.query('UPDATE matches SET latest_innings_summary = $2 WHERE id = $1', [
    match.id,
    JSON.stringify(summary),
  ]);
  matchBus.publish(match.id, { type: 'innings_summary', matchId: match.id, ...summary });
}
