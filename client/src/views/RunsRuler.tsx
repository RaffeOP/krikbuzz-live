// The three ranges to choose from, laid out on a ruler of runs. Every finished over of this match
// stands above the number of runs it brought, so fans can see what an over usually gives before
// they decide.
// Critical rule: underneath, these are ordinary radio buttons. Arrow keys, screen readers and the
// form around them work as anywhere else.
import type { Bucket } from '../api/types';
import type { OverTotal } from '../match/gameStats';
import { plural } from '../match/teams';

// The ruler ends here. An over with more runs stands at the end.
const LAST_RUN = 20;
const POSITIONS = Array.from({ length: LAST_RUN + 1 }, (_, runs) => runs);

// `from` and `to` are the runs each range covers. How many that are decides how wide it is, so
// every range lies exactly under its part of the ruler.
const RANGES: { bucket: Bucket; label: string; from: number; to: number }[] = [
  { bucket: '0-5', label: '0 to 5', from: 0, to: 5 },
  { bucket: '6-10', label: '6 to 10', from: 6, to: 10 },
  { bucket: '11+', label: '11 or more', from: 11, to: LAST_RUN },
];

const toPosition = ({ runs }: OverTotal): number => Math.min(runs, LAST_RUN);

interface RunsRulerProps {
  overs: OverTotal[];
  selected: Bucket | null;
  isDisabled: boolean;
  onSelect: (bucket: Bucket) => void;
}

/** The overs above one mark of the ruler, stacked, and the mark itself. */
function RulerPosition({ runs, overs }: { runs: number; overs: OverTotal[] }) {
  const isLabelled = runs % 5 === 0;
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center justify-end">
      {overs.map(({ innings, over }) => (
        // Blue for the first side, yellow for the second, like the scoreboard. The number of the
        // over fits in only on wider screens.
        <span
          key={`${innings}-${over}`}
          className={`figures mb-0.5 grid h-5 w-[86%] max-w-7 place-items-center rounded-sm border border-ink text-xs leading-none font-semibold sm:h-6 ${innings === 1 ? 'bg-india' : 'bg-australia'}`}
        >
          <span className="max-sm:hidden">{over}</span>
        </span>
      ))}
      <span className={`mt-1 w-0.5 bg-ink ${isLabelled ? 'h-3' : 'h-1.5'}`} />
    </div>
  );
}

/** `overs` are the finished overs to show. The range counts as chosen only through `onSelect`. */
export function RunsRuler({ overs, selected, isDisabled, onSelect }: RunsRulerProps) {
  return (
    <div className="pt-5">
      <div aria-hidden="true">
        <div className="flex min-h-20 border-b-2 border-ink">
          {POSITIONS.map((runs) => (
            <RulerPosition key={runs} runs={runs} overs={overs.filter((over) => toPosition(over) === runs)} />
          ))}
        </div>
        <div className="figures flex pt-0.5 pb-1.5 text-base text-ink-soft">
          {POSITIONS.map((runs) => (
            <span key={runs} className="flex w-0 flex-1 justify-center">
              {runs % 5 === 0 ? runs : ''}
            </span>
          ))}
        </div>
      </div>

      <div className="flex">
        {RANGES.map(({ bucket, label, from, to }) => {
          const count = overs.filter((over) => toPosition(over) >= from && toPosition(over) <= to).length;
          return (
            <div key={bucket} style={{ flexGrow: to - from + 1, flexBasis: 0 }} className="min-w-0 px-0.5">
              <label className="flex min-h-20 cursor-pointer flex-col items-center justify-center rounded-lg bg-wash px-1 text-center leading-tight transition-[background-color,transform] duration-150 hover:bg-rule active:scale-[0.98] has-checked:bg-side has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink has-disabled:cursor-not-allowed has-disabled:not-has-checked:text-ink-soft">
                <input
                  type="radio"
                  name="bucket"
                  value={bucket}
                  checked={selected === bucket}
                  disabled={isDisabled}
                  onChange={() => onSelect(bucket)}
                  className="sr-only"
                />
                <span className="text-lg font-semibold sm:text-xl">{label}</span>
                <span className="figures text-base">
                  {plural(count, 'over')}
                  <span className="sr-only"> so far</span>
                </span>
              </label>
            </div>
          );
        })}
      </div>
    </div>
  );
}
