// Answers the most common questions about a match without any AI.
// askMatch.ts uses it when Gemini is slow, over its quota or not configured, and when an AI
// answer contained a number that is not in our data.
// Critical rule: when in doubt, say that the data does not include it. A plain refusal is
// always better than an answer to a different question.
import { plural } from '../lib/plural.js';
import type { InningsFacts, MatchFacts } from './matchFacts.js';

export const REFUSAL = 'The stored match data does not include that information.';
const NOTHING_YET = 'No ball has been bowled in this game yet.';

// Checked first, because such a question can also contain a word like "score": "what will
// the final score be?" asks for a prediction, not for the score.
const OUTSIDE_OUR_DATA =
  /\b(will|predict\w*|forecast|weather|rain|toss|stadium|venue|ground|ticket\w*|price|salary|net worth|age|born|captain|umpire|career|history|world cup|ipl|yesterday|tomorrow)\b/;

function describeScore(innings: InningsFacts): string {
  const { battingTeam, runs, wickets, overs, isComplete, runsNeeded, ballsRemaining } = innings;
  const score = `${battingTeam} ${isComplete ? 'finished on' : 'are'} ${runs}/${wickets} in ${overs} overs`;
  if (runsNeeded === null || isComplete) return `${score}.`;
  return `${score} and need ${plural(runsNeeded, 'more run')} from ${plural(ballsRemaining, 'ball')}.`;
}

const ABOUT_BOWLING = /\b(wickets?|bowl\w*|economy|conceded)\b/;
const ABOUT_BATTING = /\b(runs?|scor\w*|bat\w*|balls|out|doing)\b/;

/**
 * The figures of a player the question names, by full, first or last name. Undefined if it
 * names nobody, or asks something about them that is not in their figures.
 */
function describePlayer(question: string, facts: MatchFacts): string | undefined {
  const isAboutBowling = ABOUT_BOWLING.test(question);
  if (!isAboutBowling && !ABOUT_BATTING.test(question)) return undefined;

  const words = new Set(question.split(/[^\p{L}]+/u));
  const isNamed = (name: string) =>
    name
      .toLowerCase()
      .split(' ')
      .some((part) => words.has(part));

  const batting = facts.inningsSummaries.flatMap((innings) => innings.battingCard);
  const bowling = facts.inningsSummaries.flatMap((innings) => innings.bowlingCard);
  const batter = batting.find((line) => isNamed(line.name));
  const bowler = bowling.find((line) => isNamed(line.name));

  // All-rounders are in both lists. The question decides which one is meant.
  if (bowler && (!batter || isAboutBowling)) {
    return `${bowler.name} has ${plural(bowler.wickets, 'wicket')} for ${plural(bowler.runsConceded, 'run')} in ${bowler.overs} overs.`;
  }
  if (!batter) return undefined;
  const status = batter.isOut ? 'and is out' : 'and is not out';
  return `${batter.name} has scored ${plural(batter.runs, 'run')} from ${plural(batter.ballsFaced, 'ball')} ${status}.`;
}

/** Always returns a sentence: an answer taken from `facts`, or a refusal. */
export function answerFromFacts(rawQuestion: string, facts: MatchFacts): string {
  const question = rawQuestion.toLowerCase();
  if (OUTSIDE_OUR_DATA.test(question)) return REFUSAL;

  const current = facts.inningsSummaries.at(-1);
  if (!current) return NOTHING_YET;
  const { topScorer, topWicketTaker, match } = facts;

  if (/\b(top|highest|leading|best|most)\b.*\b(scorer|score|runs|bat\w*)\b|\bscored\b.*\bmost\b/.test(question)) {
    if (!topScorer) return NOTHING_YET;
    return `${topScorer.name} is the top scorer with ${plural(topScorer.runs, 'run')} from ${plural(topScorer.ballsFaced, 'ball')}.`;
  }
  if (/\b(top|leading|best|most)\b.*\b(bowler|bowling|wickets?)\b/.test(question)) {
    if (!topWicketTaker) return 'No bowler has taken a wicket yet.';
    const { name, wickets, runsConceded } = topWicketTaker;
    return `${name} is the top bowler with ${plural(wickets, 'wicket')} for ${plural(runsConceded, 'run')}.`;
  }

  const aboutPlayer = describePlayer(question, facts);
  if (aboutPlayer) return aboutPlayer;

  if (/\brun ?rate\b/.test(question)) {
    return `${current.battingTeam} are scoring at ${current.runRate} runs per over.`;
  }
  if (/\b(who|which team)\b.*\b(won|winner|win)\b/.test(question)) {
    return match.result ? `${match.result}.` : 'The match is still going on.';
  }
  if (/\bwickets?\b/.test(question)) {
    return `${current.battingTeam} have lost ${plural(current.wickets, 'wicket')}.`;
  }
  if (/\b(score|scores|total|target|need|chase|overs)\b/.test(question)) {
    return facts.inningsSummaries.map(describeScore).join(' ');
  }
  return REFUSAL;
}
