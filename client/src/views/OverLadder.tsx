// Both innings over by over, back to back: the first side grows to the left, the second to the
// right, and the over number stands between them. So one look along a line compares the two.
// Critical rule: it is a real table. The bars are only the background of its cells, so every
// number can be read, by a person or by a screen reader, without pointing at anything.
import type { OverTotal } from '../match/gameStats';
import { plural } from '../match/teams';

export interface Side {
  team: string;
  overs: OverTotal[];
  runningTotal: number[];
  // Class names of this side's colour, for areas and for thin lines.
  field: string;
  stroke: string;
  mark: string;
}

interface OverLadderProps {
  first: Side;
  second: Side;
  oversLimit: number;
}

function OverCell({ over, highest, side, isLeft }: { over: OverTotal | undefined; highest: number; side: Side; isLeft: boolean }) {
  if (!over) return <td className="w-1/2" />;
  return (
    <td className="w-1/2 p-0">
      <div className={`flex items-center gap-2 ${isLeft ? 'flex-row-reverse' : ''}`}>
        <div
          className={`h-7 min-w-1 ${side.field} ${isLeft ? 'rounded-l' : 'rounded-r'}`}
          // The longest bar leaves room for its number and up to a few wickets.
          style={{ width: `${(over.runs / highest) * 62}%` }}
        />
        <span className="figures font-semibold">{over.runs}</span>
        {over.wickets > 0 ? (
          <span className="flex gap-0.5">
            {Array.from({ length: over.wickets }, (_, index) => (
              // A wicket is a small red stump.
              <span key={index} className="h-4 w-1.5 rounded-sm bg-cherry" aria-hidden="true" />
            ))}
            <span className="sr-only">, {plural(over.wickets, 'wicket')}</span>
          </span>
        ) : null}
      </div>
    </td>
  );
}

function SideHeading({ side, isLeft }: { side: Side; isLeft: boolean }) {
  return (
    <th scope="col" className={`w-1/2 pb-1 font-semibold ${isLeft ? 'text-right' : 'text-left'}`}>
      {side.team}
      {side.overs.length === 0 ? <span className="font-normal text-ink-soft">, yet to bat</span> : null}
    </th>
  );
}

/** One row per over of the match, so there is an empty row for each over still to come. */
export function OverLadder({ first, second, oversLimit }: OverLadderProps) {
  const highest = Math.max(1, ...[...first.overs, ...second.overs].map(({ runs }) => runs));
  return (
    <table className="w-full table-fixed border-separate border-spacing-y-0.5">
      <caption className="pb-3 text-left text-ink-soft">
        Runs in each over. A red mark is a wicket.
      </caption>
      <thead>
        <tr>
          <SideHeading side={first} isLeft />
          <th scope="col" className="w-12 pb-1">
            <span className="sr-only">Over</span>
          </th>
          <SideHeading side={second} isLeft={false} />
        </tr>
      </thead>
      <tbody>
        {Array.from({ length: oversLimit }, (_, index) => (
          <tr key={index}>
            <OverCell over={first.overs[index]} highest={highest} side={first} isLeft />
            <th scope="row" className="figures w-12 text-center font-normal text-ink-soft">{index + 1}</th>
            <OverCell over={second.overs[index]} highest={highest} side={second} isLeft={false} />
          </tr>
        ))}
      </tbody>
    </table>
  );
}
