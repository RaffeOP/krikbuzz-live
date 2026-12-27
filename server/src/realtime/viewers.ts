// Counts how many fans are connected to this server for each match.
// wsHub.ts keeps the count; commentary.ts and inningsSummary.ts ask before they use Gemini.
// Critical rule: the daily AI quota would be gone within an hour if we also spent it on balls
// that nobody watches. The demo runs day and night, its audience does not.
const viewerCounts = new Map<string, number>();

/** A fan of this match has connected. */
export function addViewer(matchId: string): void {
  viewerCounts.set(matchId, (viewerCounts.get(matchId) ?? 0) + 1);
}

/** A fan has left. The last one to leave removes the entry, so the Map cannot grow forever. */
export function removeViewer(matchId: string): void {
  const remaining = (viewerCounts.get(matchId) ?? 0) - 1;
  if (remaining > 0) viewerCounts.set(matchId, remaining);
  else viewerCounts.delete(matchId);
}

/** True if at least one fan is connected to this server for the match. */
export function isBeingWatched(matchId: string): boolean {
  return viewerCounts.has(matchId);
}
