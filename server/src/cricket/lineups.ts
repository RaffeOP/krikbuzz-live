// The two teams that play the demo match, in batting order.
// ballCommit.ts uses this file to pick the next batter and the bowler of each over.
// The players are made up, so the simulator never credits invented runs or wickets to
// a real cricketer.
const LINEUPS: Record<string, string[]> = {
  'India XI': [
    'Aarav Kulkarni',
    'Ishaan Bhatt',
    'Kabir Nair',
    'Rohan Deshmukh',
    'Dev Malhotra',
    'Nikhil Rawat',
    'Manav Grewal',
    'Yash Solanki',
    'Tarun Pillai',
    'Farhan Qureshi',
    'Sameer Joshi',
  ],
  'Australia XI': [
    'Liam Hargrave',
    'Jack Thornbury',
    'Ethan Calloway',
    'Noah Winslow',
    'Cooper Lang',
    'Mitch Barrow',
    'Hamish Doyle',
    'Riley Stanton',
    'Lachlan Frost',
    'Angus Whitlock',
    'Blake Everard',
  ],
};

// The last five in the batting order do the bowling.
const BOWLER_COUNT = 5;

/** All eleven players in batting order. Throws if the team has no lineup here. */
export function getBattingOrder(team: string): string[] {
  const lineup = LINEUPS[team];
  if (!lineup) throw new Error(`No lineup for team "${team}"`);
  return lineup;
}

/**
 * Who bowls a given over (numbered from 1). Taking the five bowlers in turn means
 * nobody bowls two overs in a row, and in a 10-over innings each bowls exactly two.
 */
export function getBowlerForOver(team: string, overNumber: number): string {
  const bowlers = getBattingOrder(team).slice(-BOWLER_COUNT);
  const bowler = bowlers[(overNumber - 1) % bowlers.length];
  if (!bowler) throw new Error(`No bowler for over ${overNumber} of team "${team}"`);
  return bowler;
}
