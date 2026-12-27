// Everything that can be counted: runs per over, the race between both sides, how the balls went,
// and the figures of every player. It is all worked out from the stored balls.
// Critical rule: a chart is never drawn from half a match. After a reload the app first has only
// the last 20 balls, and offline it stays that way. Then the charts are left out and we say why.
import { memo } from 'react';

import type { Ball, Match, Scorecard } from '../api/types';
import { getCurrentGame, getOutcomes, getOverTotals, getRunningTotal, hasWholeGame } from '../match/gameStats';
import { getKit, getSides, plural } from '../match/teams';
import { EmptyNote, LoadingLines } from '../ui/Notes';
import { OverLadder, type Side } from './OverLadder';
import { PlayerTables } from './PlayerTables';
import { RaceChart } from './RaceChart';

const KIT_CLASSES = {
  india: { field: 'bg-india', stroke: 'stroke-india-mark', mark: 'fill-india-mark' },
  australia: { field: 'bg-australia', stroke: 'stroke-australia-mark', mark: 'fill-australia-mark' },
};

/** One bar for the whole innings, split by what happened on each ball, with a legend in words. */
function BallsBar({ balls, team }: { balls: Ball[]; team: string }) {
  const { dots, runs, boundaries, wickets } = getOutcomes(balls);
  const parts = [
    { count: dots, label: plural(dots, 'dot'), color: 'bg-rule' },
    { count: runs, label: `${runs} for 1, 2 or 3`, color: 'bg-ink-soft' },
    { count: boundaries, label: boundaries === 1 ? '1 four or six' : `${boundaries} fours and sixes`, color: 'bg-side' },
    { count: wickets, label: plural(wickets, 'wicket'), color: 'bg-cherry' },
  ].filter(({ count }) => count > 0);
  return (
    <section>
      <h2 className="text-2xl font-semibold">Every ball of {team}</h2>
      <div className="mt-3 flex h-10 gap-0.5 overflow-hidden rounded-lg" aria-hidden="true">
        {parts.map(({ count, label, color }) => (
          <div key={label} className={color} style={{ flexGrow: count, flexBasis: 0 }} />
        ))}
      </div>
      <ul className="figures mt-2.5 flex flex-wrap gap-x-5 gap-y-1">
        {parts.map(({ label, color }) => (
          <li key={label} className="flex items-center gap-2">
            <span className={`size-3.5 rounded ${color}`} aria-hidden="true" />
            {label}
          </li>
        ))}
      </ul>
    </section>
  );
}

function MatchCharts({ match, scorecard, balls }: { match: Match; scorecard: Scorecard; balls: Ball[] }) {
  const game = getCurrentGame(balls);
  if (!hasWholeGame(game, scorecard)) {
    return (
      <EmptyNote>
        The charts need every ball of the match. They appear as soon as the app is online and has
        loaded them.
      </EmptyNote>
    );
  }
  if (game.length === 0) return <EmptyNote>The charts start with the first ball.</EmptyNote>;

  const toSide = (team: string, innings: number): Side => {
    const overs = getOverTotals(game.filter((ball) => ball.innings === innings));
    return { team, overs, runningTotal: getRunningTotal(overs), ...KIT_CLASSES[getKit(team)] };
  };
  const [first, second] = [toSide(match.team_a, 1), toSide(match.team_b, 2)];
  const [battingTeam] = getSides(match.team_a, match.team_b, scorecard.currentInnings);

  return (
    <>
      <section>
        <h2 className="text-2xl font-semibold">Over by over</h2>
        <OverLadder first={first} second={second} oversLimit={match.overs_limit} />
      </section>
      <section>
        <h2 className="pb-1 text-2xl font-semibold">
          {scorecard.target === null ? 'The innings so far' : `The race to ${scorecard.target}`}
        </h2>
        <RaceChart sides={[first, second].filter(({ overs }) => overs.length > 0)} oversLimit={match.overs_limit} />
      </section>
      <BallsBar balls={game.filter((ball) => ball.innings === scorecard.currentInnings)} team={battingTeam} />
    </>
  );
}

interface NumbersViewProps {
  match: Match | null;
  scorecard: Scorecard | null;
  balls: Ball[];
}

/** Charts first, then the figures of the players. Drawn again only when a ball arrives. */
export const NumbersView = memo(function NumbersView({ match, scorecard, balls }: NumbersViewProps) {
  if (!match || !scorecard) return <LoadingLines count={10} label="Loading the numbers" />;
  return (
    <div className="space-y-12">
      <MatchCharts match={match} scorecard={scorecard} balls={balls} />
      <PlayerTables scorecard={scorecard} />
    </div>
  );
});
