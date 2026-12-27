// The scoreboard: one field in the colour of the side at bat, the score as large as it gets, and
// the umpire, who signals every ball. It is always on screen.
// Critical rule: all text here is dark ink on the full field. The colour changes with the match,
// and ink is readable on all three of them.
import type { ReactNode } from 'react';

import type { Ball, Match, Scorecard } from '../api/types';
import { describeSituation } from '../match/situation';
import { getSides, getSurname } from '../match/teams';
import { OverRow } from './OverRow';
import { ScoreWheels } from './ScoreWheels';
import { getSignal, SIGNALS } from './signals';
import { Umpire } from './Umpire';
import type { Call } from './useUmpire';

const BALLS_PER_OVER = 6;

interface StageProps {
  match: Match | null;
  scorecard: Scorecard | null;
  balls: Ball[];
  liveBall: Ball | null;
  call: Call | null;
  onReplay: (ball: Ball) => void;
  // Called when the umpire himself is tapped.
  onTeach: () => void;
  // On phones the other views need the space, so only the score and the umpire remain there.
  isCompact: boolean;
  topBar: ReactNode;
  className: string;
}

function PlayersTable({ scorecard }: { scorecard: Scorecard }) {
  const { battingCard, bowlingCard, striker, nonStriker, currentBowler } = scorecard;
  const bowler = bowlingCard.find(({ name }) => name === currentBowler);
  const rows: [role: string, name: string | null, figures: string][] = [
    ['Facing', striker],
    ['Other end', nonStriker],
  ].map(([role, name]) => {
    const line = battingCard.find((batter) => batter.name === name);
    return [role ?? '', name ?? null, line ? `${line.runs} (${line.ballsFaced})` : ''];
  });
  if (bowler) rows.push(['Bowling', bowler.name, `${bowler.wickets} for ${bowler.runsConceded}`]);

  return (
    <table className="text-left">
      <caption className="sr-only">Players in the middle</caption>
      <tbody>
        {rows.map(([role, name, figures], index) => (
          <tr key={role} className={index === 0 ? 'font-bold' : 'font-medium'}>
            <th scope="row" className="hidden pr-4 font-normal @[48rem]:table-cell">{role}</th>
            <td className="pr-3 sm:pr-4">
              {name ? (
                <>
                  {/* The full name only if the scoreboard itself (not the window) is wide enough. A very
                      long one is cut off, or it would run into the umpire. */}
                  <span className="hidden max-w-[9em] truncate @[48rem]:block">{name}</span>
                  <span className="block max-w-[6em] truncate @[48rem]:hidden">{getSurname(name)}</span>
                </>
              ) : (
                'Next batter'
              )}
              {index === 0 ? <span className="sr-only"> (on strike)</span> : null}
            </td>
            <td className="figures whitespace-nowrap">{figures}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * What a screen reader announces. A ball lands every 2.5 seconds, so reading each one aloud
 * would never stop. Only signals and the end of an over are announced.
 */
function getAnnouncement(scorecard: Scorecard, liveBall: Ball | null, team: string): string {
  if (!liveBall) return '';
  const signal = getSignal(liveBall);
  const isBigBall = signal === 'four' || signal === 'six' || signal === 'out';
  const isOverDone = liveBall.is_legal && scorecard.legalBalls % BALLS_PER_OVER === 0;
  if (!isBigBall && !isOverDone) return '';
  const event = isBigBall ? `${SIGNALS[signal].label}, ${liveBall.batsman}. ` : 'End of the over. ';
  return `${event}${team} ${scorecard.runs} for ${scorecard.wickets}, ${scorecard.overs} overs.`;
}

/**
 * The colour of the whole scoreboard. When it changes, the new colour rises from the ground like
 * water. The old one stays underneath until it is covered.
 */
function ColorField({ color, floodKey }: { color: string; floodKey: string }) {
  return (
    <>
      <div className={`absolute inset-0 -z-20 transition-colors duration-0 delay-600 ${color}`} />
      {/* A new key makes a new element, and that starts the animation from the beginning. */}
      <div key={floodKey} className={`animate-flood absolute inset-0 -z-10 ${color}`} />
    </>
  );
}

/** The size of the runs. On phones it depends on whether the view below needs the space. */
function getScoreSize(isCompact: boolean): string {
  const phoneSize = isCompact
    ? 'max-lg:inline max-lg:text-5xl'
    : 'text-[clamp(5.25rem,29cqw,9rem)] leading-[0.88] short:text-6xl';
  return `-ml-[0.03em] block font-bold tracking-tight lg:text-[clamp(7rem,min(32cqw,24dvh),20rem)] lg:leading-[0.86] ${phoneSize}`;
}

/**
 * The scoreboard before the first score has arrived. It is exactly as tall as the real one, so
 * that nothing below it jumps when the score comes in.
 */
function EmptyBoard({ isCompact }: { isCompact: boolean }) {
  return (
    <div role="status" className="relative z-10 py-1 lg:py-6">
      <p className="text-lg font-semibold lg:text-2xl">Getting the score</p>
      <p aria-hidden="true" className="leading-none font-stretch-expanded">
        <span className={getScoreSize(isCompact)}>–</span>
        <span className="text-2xl lg:text-4xl">&nbsp;</span>
      </p>
      <div className={`h-40.5 ${isCompact ? 'hidden' : 'lg:hidden short:hidden'}`} />
    </div>
  );
}

/**
 * Shows the score as soon as there is one, live or saved, and an empty board before that. The
 * umpire is a button: a tap teaches the next signal.
 */
export function Stage(props: StageProps) {
  const { match, scorecard, balls, liveBall, call, onReplay, onTeach, isCompact, topBar, className } = props;
  const team = match && scorecard ? getSides(match.team_a, match.team_b, scorecard.currentInnings)[0] : '';
  const isWicket = call?.signal === 'out';

  return (
    <section
      aria-label="Scoreboard"
      // "clip" and not "hidden": a hidden area can still be scrolled by the browser, for example to
      // show the umpire when he gets the keyboard focus, and the score would slide away.
      className={`@container relative isolate flex flex-col overflow-clip ${className}`}
    >
      <ColorField color={isWicket ? 'bg-cherry' : 'bg-side'} floodKey={isWicket ? 'wicket' : team} />
      <div className="relative z-20 px-4 pt-2 lg:px-8 lg:pt-5">{topBar}</div>

      <div className="relative flex min-h-0 flex-1 flex-col px-4 lg:px-8">
        {match && scorecard ? (
          // The text lies above the umpire but lets clicks through, so he can be tapped.
          <div className="pointer-events-none relative z-10 flex flex-col py-1 lg:flex-1 lg:py-6">
            <p className="sr-only" aria-live="polite">
              {getAnnouncement(scorecard, liveBall, team)}
            </p>
            <h1 className="text-lg font-semibold lg:text-2xl">
              {team}
              <span className="sr-only">, {match.title}</span>
            </h1>
            <p className="figures leading-none font-stretch-expanded">
              <span className={getScoreSize(isCompact)}>
                <ScoreWheels value={scorecard.runs} />
              </span>
              <span className={`font-semibold font-stretch-normal lg:text-4xl ${isCompact ? 'max-lg:pl-2 max-lg:text-lg' : 'text-2xl'}`}>
                {' '}for {scorecard.wickets}, {scorecard.overs} overs
              </span>
            </p>
            <p
              className={`mt-2 max-w-[24ch] text-lg leading-snug font-medium text-balance lg:mt-5 lg:min-h-[2lh] lg:max-w-[22ch] lg:text-3xl ${isCompact ? 'max-lg:hidden' : 'max-lg:min-h-[2lh] short:hidden'}`}
            >
              {call?.text ?? describeSituation(scorecard, match)}
            </p>
            <div className={`mt-auto pt-3 pb-4 lg:text-xl ${isCompact ? 'max-lg:hidden' : 'short:hidden'}`}>
              <PlayersTable scorecard={scorecard} />
            </div>
          </div>
        ) : (
          <EmptyBoard isCompact={isCompact} />
        )}

        {/* He stands on the white line above the over row, the crease. */}
        <button
          type="button"
          onClick={onTeach}
          aria-label="Learn the umpire's signals"
          title="Tap to learn the umpire's signals"
          className={`absolute right-0 -bottom-1 rounded-2xl -outline-offset-8 lg:-right-1 lg:h-[min(80%,78cqw)] ${isCompact ? 'max-lg:-bottom-[120%] max-lg:h-[235%]' : 'h-[min(96%,62cqw)]'}`}
        >
          <Umpire call={call} className="h-full w-auto" />
        </button>
      </div>

      <div className={`relative z-10 border-t-4 border-chalk bg-ink px-4 py-1.5 lg:px-8 lg:py-3 ${isCompact ? 'max-lg:hidden' : ''}`}>
        <OverRow balls={balls} onReplay={onReplay} />
      </div>
    </section>
  );
}
