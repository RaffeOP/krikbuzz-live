// How the position of a ball is written, for example "14.3".
// The feed, the over row and the umpire's replay text all use it, so a ball has the same name
// everywhere.
// Critical rule: this is only for people to read. Balls are identified by their seq, because a wide
// and the ball bowled again in its place have the same position.
import type { Ball } from '../api/types';

/**
 * "14.3" is the 3rd ball after 14 complete overs, so it belongs to the 15th over. The server
 * counts overs from 1, which is why one is taken off.
 */
export function getOverLabel(ball: Ball): string {
  return `${ball.over_number - 1}.${ball.ball_in_over}`;
}
