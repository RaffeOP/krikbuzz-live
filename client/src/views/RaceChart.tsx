// The running total of both sides after each over, as two lines. Where they cross, the chase has
// overtaken the first innings. NumbersView.tsx shows it once every ball of the match is there.
// Critical rule: an over that is still going on is drawn as far as it has got. At the full over it
// would look as if the side had needed all six balls for those runs.
import { useWidth } from '../hooks/useWidth';
import { getOversBowled } from '../match/gameStats';
import type { Side } from './OverLadder';

const HEIGHT = 240;
const MARGIN = { top: 26, right: 96, bottom: 26, left: 34 };

/** Round steps for the axis, about four of them: 5, 10, 15... or 50, 100, 150... */
function getAxisSteps(highest: number): number[] {
  const size = [5, 10, 20, 25, 50, 100, 200].find((step) => highest / step <= 4) ?? 200;
  return Array.from({ length: Math.ceil(highest / size) + 1 }, (_, index) => index * size);
}

/** `sides` has one entry during the first innings and two during the chase. */
export function RaceChart({ sides, oversLimit }: { sides: Side[]; oversLimit: number }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const ends = sides.map(({ runningTotal }) => runningTotal.at(-1) ?? 0);
  const steps = getAxisSteps(Math.max(10, ...ends));

  const plotWidth = width - MARGIN.left - MARGIN.right;
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const toX = (over: number) => MARGIN.left + (plotWidth * over) / oversLimit;
  const toY = (runs: number) => MARGIN.top + plotHeight * (1 - runs / (steps.at(-1) ?? 1));

  const summary = sides
    .map(({ team, overs }, index) => `${team} ${ends[index]} after ${getOversBowled(overs).toFixed(1)} overs`)
    .join(', ');

  return (
    <div ref={ref} style={{ height: HEIGHT }}>
      {width > 0 ? (
        <svg width={width} height={HEIGHT} role="img" aria-label={`Total after each over. ${summary}`} className="figures fill-ink-soft">
          {steps.map((step) => (
            <g key={step}>
              <line x1={MARGIN.left} x2={width - MARGIN.right} y1={toY(step)} y2={toY(step)} className="stroke-rule" />
              <text x={MARGIN.left - 8} y={toY(step) + 5} textAnchor="end">{step}</text>
            </g>
          ))}
          {[0, Math.round(oversLimit / 2), oversLimit].map((over) => (
            <text key={over} x={toX(over)} y={HEIGHT - 4} textAnchor="middle">
              {over === oversLimit ? `${over} overs` : over}
            </text>
          ))}
          {sides.map(({ team, overs, runningTotal, stroke, mark }, index) => {
            // Only the last point can lie between two overs.
            const oversBowled = getOversBowled(overs);
            const [x, y] = [toX(oversBowled), toY(ends[index] ?? 0)];
            // If the lines end close together, the lower one's label moves below its dot.
            const other = ends[1 - index];
            const isCrowded = other !== undefined && Math.abs(toY(other) - y) < 22 && y > toY(other);
            return (
              <g key={team}>
                <polyline
                  points={runningTotal.map((runs, over) => `${toX(Math.min(over, oversBowled))},${toY(runs)}`).join(' ')}
                  fill="none"
                  strokeWidth="3"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  className={stroke}
                />
                <circle cx={x} cy={y} r="6" strokeWidth="2" className={`stroke-chalk ${mark}`} />
                {/* The white edge around the letters keeps a grid line from running through them. */}
                <text
                  x={x + 12}
                  y={y + (isCrowded ? 22 : 5)}
                  strokeWidth="6"
                  strokeLinejoin="round"
                  className="fill-ink stroke-chalk font-semibold [paint-order:stroke]"
                >
                  {team.split(' ')[0]} {ends[index]}
                </text>
              </g>
            );
          })}
        </svg>
      ) : null}
    </div>
  );
}
