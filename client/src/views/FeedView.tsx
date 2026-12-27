// The match as text, newest over first. Each over is a short paragraph of balls under its own
// heading, the way a reporter would write it down.
// Critical rule: lines are memoised. A new ball every 2.5 seconds must only draw one new line and
// leave the ones below it untouched.
import { memo } from 'react';

import type { Ball, InningsSummary } from '../api/types';
import { getOverLabel } from '../match/ballInfo';
import { isWrittenByAi } from '../match/commentarySource';
import { getOverTotals, type OverTotal } from '../match/gameStats';
import { plural } from '../match/teams';
import { SignalIcon } from '../stage/SignalIcon';
import { getSignal, type SignalName, SIGNALS } from '../stage/signals';
import { EmptyNote, LoadingLines } from '../ui/Notes';

// The page keeps all balls of the match for the charts. The feed shows the newest overs of them.
const VISIBLE_OVERS = 14;

function getSignColor(signal: SignalName): string {
  if (signal === 'out') return 'bg-cherry';
  if (signal === 'four' || signal === 'six') return 'bg-side';
  return 'bg-wash hover:bg-rule';
}

interface FeedLineProps {
  ball: Ball;
  // Only the newest line moves. Otherwise all of them would whenever the view is opened.
  isNewest: boolean;
  onReplay: (ball: Ball) => void;
}

const FeedLine = memo(function FeedLine({ ball, isNewest, onReplay }: FeedLineProps) {
  const signal = getSignal(ball);
  const isBig = signal === 'four' || signal === 'six' || signal === 'out';
  const isFromAi = ball.commentary !== null && isWrittenByAi(ball.commentary);
  return (
    <li className={`grid grid-cols-[2.25rem_2.75rem_minmax(0,1fr)] items-start gap-x-2 py-1.5 ${isNewest ? 'animate-land' : ''}`}>
      <span className="figures pt-2.5 text-ink-soft">{getOverLabel(ball)}</span>
      {signal ? (
        <button
          type="button"
          onClick={() => onReplay(ball)}
          aria-label={`${SIGNALS[signal].label}. Show the umpire's signal`}
          title={SIGNALS[signal].description}
          className={`grid size-11 place-items-center rounded-lg transition-colors duration-150 ${getSignColor(signal)}`}
        >
          <SignalIcon signal={signal} className="size-8" />
        </button>
      ) : (
        <span className="figures grid size-11 place-items-center text-xl font-semibold">
          {ball.runs}
          <span className="sr-only">{ball.runs === 1 ? ' run' : ' runs'}</span>
        </span>
      )}
      <p className={`max-w-[60ch] pt-2.5 ${isBig ? 'text-xl leading-snug font-semibold' : ''}`}>
        {/* The commentary comes about a second after the ball. Until then, the bare facts. */}
        {ball.commentary ?? `${ball.bowler} to ${ball.batsman}`}
        {isFromAi ? (
          <abbr title="Written by AI from the data of this ball" className="ml-2 text-base font-normal text-ink-soft no-underline">
            AI
          </abbr>
        ) : null}
      </p>
    </li>
  );
});

interface OverGroup {
  total: OverTotal;
  // False if the over began before our first ball. Its sum would be too low, so it is left out.
  isWhole: boolean;
  newestFirst: Ball[];
}

/** Splits the balls into overs, newest over first. */
function groupByOver(balls: Ball[]): OverGroup[] {
  const totals = getOverTotals(balls);
  const hasFirstBall = balls[0]?.over_number === 1 && balls[0].ball_in_over === 1;
  let end = balls.length;
  return totals
    .map((total, index) => ({ total, isWhole: index > 0 || hasFirstBall }))
    .toReversed()
    .slice(0, VISIBLE_OVERS)
    .map(({ total, isWhole }) => {
      const start =
        balls.findLastIndex(
          (ball, index) => index < end && (ball.over_number !== total.over || ball.innings !== total.innings),
        ) + 1;
      const newestFirst = balls.slice(start, end).toReversed();
      end = start;
      return { total, isWhole, newestFirst };
    });
}

function InningsStory({ summary }: { summary: InningsSummary }) {
  return (
    <article className="rounded-2xl bg-wash px-5 py-4">
      <h2 className="text-2xl leading-tight font-semibold">{summary.battingTeam}, innings over</h2>
      <ul className="mt-2 max-w-[60ch] space-y-1.5">
        {summary.highlights.map((highlight) => (
          <li key={highlight}>{highlight}</li>
        ))}
      </ul>
    </article>
  );
}

interface FeedViewProps {
  // Oldest first.
  balls: Ball[];
  summary: InningsSummary | null;
  isLoading: boolean;
  onReplay: (ball: Ball) => void;
}

/** Lines while loading, a note before the first ball, and then the newest 14 overs. */
export function FeedView({ balls, summary, isLoading, onReplay }: FeedViewProps) {
  if (balls.length === 0) {
    return isLoading ? (
      <LoadingLines count={8} label="Loading the latest balls" />
    ) : (
      <EmptyNote>No ball has been bowled yet. The first one shows up here by itself.</EmptyNote>
    );
  }

  const groups = groupByOver(balls);
  // The summary stands where it happened: between the last over of that innings and the first
  // over of the next. In a run of very short innings that could fit twice; the newest one counts.
  const breakIndex = groups.findIndex(
    ({ total }, index) =>
      index > 0 && total.innings !== groups[index - 1]?.total.innings && total.innings === summary?.innings,
  );
  return (
    <div className="space-y-8">
      {groups.map(({ total, isWhole, newestFirst }, index) => (
        <div key={`${total.innings}-${total.over}-${newestFirst.at(-1)?.seq}`} className="space-y-8">
          {index === breakIndex && summary ? <InningsStory summary={summary} /> : null}
          <section>
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-rule pb-1.5">
              <h2 className="text-2xl font-semibold">Over {total.over}</h2>
              <p className="figures text-ink-soft">
                {newestFirst[0]?.bowler}
                {isWhole ? `, ${plural(total.runs, 'run')}` : null}
                {isWhole && total.wickets > 0 ? `, ${plural(total.wickets, 'wicket')}` : null}
              </p>
            </div>
            <ol aria-label={`Balls of over ${total.over}, newest first`} className="pt-1.5">
              {newestFirst.map((ball, ballIndex) => (
                <FeedLine key={ball.seq} ball={ball} isNewest={index === 0 && ballIndex === 0} onReplay={onReplay} />
              ))}
            </ol>
          </section>
        </div>
      ))}
    </div>
  );
}
