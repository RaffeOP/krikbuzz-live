// The wicket next to the umpire: three stumps with two bails on top. Umpire.tsx draws it.
// When a batter is bowled, stumped or run out, the bails fly and the stumps lean, because that is
// how those wickets fall.
// Critical rule: a catch or an lbw leaves them standing. Nobody touched the stumps then.
import type { Ball } from '../api/types';

const OUTLINE = 5;
const TOP = 566;
const GROUND = 752;
const STUMP_X = [132, 161, 190];

/** True for the wickets in which the ball or a fielder breaks the stumps. */
export const breaksStumps = (ball: Ball | null | undefined): boolean =>
  ball?.wicket === true && ['bowled', 'stumped', 'run_out'].includes(ball.wicket_type ?? '');

function Stick({ from, to, width }: { from: [number, number]; to: [number, number]; width: number }) {
  const path = `M${from.join(' ')}L${to.join(' ')}`;
  return (
    <>
      <path d={path} strokeWidth={width + OUTLINE * 2} className="stroke-ink" />
      <path d={path} strokeWidth={width} className="stroke-chalk" />
    </>
  );
}

/** Three stumps and two bails, whole or broken. They go back by themselves when `areBroken` ends. */
export function Stumps({ areBroken }: { areBroken: boolean }) {
  // Each part turns around a point of its own: a stump around its foot in the ground, a bail
  // around its middle. The classes move them there and back.
  const move = 'transition-transform duration-500 ease-out';
  const lean = ['-rotate-14', 'rotate-3', 'rotate-10'];
  return (
    <g>
      {STUMP_X.map((x, index) => (
        <g
          key={x}
          className={`${move} ${areBroken ? lean[index] : ''}`}
          style={{ transformOrigin: `${x}px ${GROUND}px` }}
        >
          <Stick from={[x, TOP + 12]} to={[x, GROUND]} width={9} />
        </g>
      ))}
      <g
        className={`${move} ${areBroken ? '-translate-x-16 -translate-y-52 -rotate-160' : ''}`}
        style={{ transformOrigin: `146px ${TOP}px` }}
      >
        <Stick from={[134, TOP]} to={[157, TOP]} width={5} />
      </g>
      <g
        className={`${move} ${areBroken ? 'translate-x-10 -translate-y-64 rotate-200' : ''}`}
        style={{ transformOrigin: `176px ${TOP}px` }}
      >
        <Stick from={[165, TOP]} to={[188, TOP]} width={5} />
      </g>
    </g>
  );
}
