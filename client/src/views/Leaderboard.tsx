// The ranking of all fans who predicted overs. PredictView.tsx shows it under the question.
// The server sends a new ranking after every over, so nothing is loaded here.
// Critical rule: the order and the ranks come from the server. Sorting again here could break ties
// in a different way than the server does.
import type { LeaderboardEntry } from '../api/types';
import { EmptyNote, ErrorNote, LoadingLines } from '../ui/Notes';

interface LeaderboardProps {
  // Null while loading.
  entries: LeaderboardEntry[] | null;
  ownUserId: string | undefined;
  hasError: boolean;
  onRetry: () => void;
}

function Ranking({ entries, ownUserId }: { entries: LeaderboardEntry[]; ownUserId: string | undefined }) {
  return (
    <table className="figures w-full">
      <caption className="sr-only">Leaderboard</caption>
      <thead className="text-ink-soft">
        <tr>
          <th scope="col" className="w-14 py-1 text-left font-normal">
            <span className="sr-only">Rank</span>
          </th>
          <th scope="col" className="py-1 text-left font-normal">Fan</th>
          <th scope="col" className="py-1 text-right font-normal whitespace-nowrap">This match</th>
          <th scope="col" className="py-1 pr-2 pl-4 text-right font-normal">All</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((entry) => {
          const isOwn = entry.userId === ownUserId;
          // The first three are set larger. Rank is already an order, it needs no medals.
          const isLeading = entry.rank <= 3;
          return (
            <tr key={entry.userId} className={`border-t border-rule ${isOwn ? 'bg-side' : ''}`}>
              <td className={`pl-2 font-bold font-stretch-expanded ${isLeading ? 'py-2 text-4xl leading-none' : 'py-2 text-xl'}`}>{entry.rank}</td>
              <th scope="row" className={`w-full max-w-0 truncate py-2 text-left font-medium ${isLeading ? 'text-xl' : ''}`}>
                {isOwn ? `${entry.name}, you` : entry.name}
              </th>
              <td className="py-2 text-right">{entry.gamePoints}</td>
              <td className="py-2 pr-2 pl-4 text-right text-xl font-bold">{entry.points}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Loading, empty, error or the ranking, with the own row in the colour of the side at bat. */
export function Leaderboard({ entries, ownUserId, hasError, onRetry }: LeaderboardProps) {
  let content = <LoadingLines count={4} label="Loading the leaderboard" />;
  if (entries && entries.length > 0) content = <Ranking entries={entries} ownUserId={ownUserId} />;
  else if (entries) content = <EmptyNote>Nobody has points yet. Guess the next over to be the first.</EmptyNote>;
  else if (hasError) content = <ErrorNote message="The leaderboard could not be loaded." onRetry={onRetry} />;

  return (
    <section aria-label="Leaderboard">
      <h2 className="pb-1 text-2xl font-semibold">Best guessers</h2>
      {content}
    </section>
  );
}
