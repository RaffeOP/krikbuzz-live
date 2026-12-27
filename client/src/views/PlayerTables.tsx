// The full batting and bowling figures of the innings being played.
// NumbersView.tsx shows them under the charts.
// Critical rule: these come ready-made in the scorecard. So unlike the charts they are right even if
// this phone does not have every ball, for example offline.
import type { ReactNode } from 'react';

import type { BattingLine, Scorecard } from '../api/types';

const WICKET_LABELS = {
  bowled: 'bowled',
  caught: 'caught',
  lbw: 'lbw',
  run_out: 'run out',
  stumped: 'stumped',
} as const;

function describeDismissal({ isOut, wicketType }: BattingLine): string {
  if (!isOut) return 'not out';
  return wicketType ? WICKET_LABELS[wicketType] : 'out';
}

interface FiguresTableProps {
  title: string;
  columns: [short: string, full: string][];
  rows: { name: string; note?: string; values: ReactNode[] }[];
}

function FiguresTable({ title, columns, rows }: FiguresTableProps) {
  return (
    <table className="figures w-full">
      <caption className="pb-1.5 text-left text-2xl font-semibold">{title}</caption>
      <thead>
        <tr className="text-ink-soft">
          <th scope="col" className="py-1 text-left font-normal">
            <span className="sr-only">Player</span>
          </th>
          {columns.map(([short, full]) => (
            <th key={short} scope="col" className="py-1 pl-3 text-right font-normal">
              <abbr title={full} className="no-underline">{short}</abbr>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ name, note, values }) => (
          <tr key={name} className="border-t border-rule transition-colors duration-150 hover:bg-wash">
            <th scope="row" className="py-2 text-left leading-tight font-medium">
              {name}
              {note ? <span className="block text-base font-normal text-ink-soft">{note}</span> : null}
            </th>
            {values.map((value, index) => (
              <td key={index} className={`py-2 pl-3 text-right ${index === 0 ? 'text-xl font-bold' : ''}`}>{value}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Two tables: everyone who has batted, and everyone who has bowled. */
export function PlayerTables({ scorecard }: { scorecard: Scorecard }) {
  return (
    <>
      <FiguresTable
        title="Batting"
        columns={[['R', 'Runs'], ['B', 'Balls'], ['4s', 'Fours'], ['6s', 'Sixes'], ['SR', 'Strike rate']]}
        rows={scorecard.battingCard.map((line) => ({
          name: line.name,
          note: describeDismissal(line),
          values: [line.runs, line.ballsFaced, line.fours, line.sixes, line.strikeRate.toFixed(0)],
        }))}
      />
      <FiguresTable
        title="Bowling"
        columns={[['W', 'Wickets'], ['R', 'Runs'], ['O', 'Overs'], ['Econ', 'Runs per over']]}
        rows={scorecard.bowlingCard.map((line) => ({
          name: line.name,
          values: [line.wickets, line.runsConceded, line.overs, line.economy.toFixed(1)],
        }))}
      />
    </>
  );
}
