// Small helpers about the two sides: their colour, who bats first, and short names.
// Used by everything that shows a team or a player.
// Critical rule: team_a always bats first. The server follows the same rule (choosePlayers in
// server/src/cricket/ballCommit.ts), so nobody has to send who is batting.
export type Kit = 'india' | 'australia';

/** Which colours belong to a team. The names are the values of data-batting in index.css. */
export const getKit = (team: string): Kit => (team.startsWith('India') ? 'india' : 'australia');

/** The side at bat comes first. team_a always bats first. */
export function getSides(teamA: string, teamB: string, innings: number): [batting: string, bowling: string] {
  return innings === 1 ? [teamA, teamB] : [teamB, teamA];
}

/** "1 run", "2 runs". */
export const plural = (count: number, word: string): string =>
  `${count} ${word}${count === 1 ? '' : 's'}`;

/** "Ethan Calloway" becomes "Calloway", where space is short. */
export const getSurname = (name: string): string => name.split(' ').at(-1) ?? name;
