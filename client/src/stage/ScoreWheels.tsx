// The score as it looks on an old scoreboard: every digit is a wheel with the numbers 0 to 9, and
// when runs are scored the wheels turn to the new number. Stage.tsx uses it for the runs.
// Critical rule: the wheels are for the eye. Screen readers get the number itself, once. Otherwise
// they would read out all ten digits of every wheel.
const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

function Wheel({ digit }: { digit: number }) {
  return (
    <span className="inline-block h-[1lh] overflow-hidden">
      {/* All ten digits stand below each other. Moving the strip up by one tenth of its height
          for each step brings the wanted one into the window. */}
      <span
        className="block transition-transform duration-700 ease-out"
        style={{ transform: `translateY(${-digit * 10}%)` }}
      >
        {DIGITS.map((value) => (
          <span key={value} className="block h-[1lh]">
            {value}
          </span>
        ))}
      </span>
    </span>
  );
}

/** Shows a whole number of any length. It grows a new wheel when 99 becomes 100. */
export function ScoreWheels({ value }: { value: number }) {
  const digits = [...String(value)];
  return (
    <>
      <span className="sr-only">{value}</span>
      <span aria-hidden="true" className="inline-flex">
        {digits.map((digit, index) => (
          // Counted from the right, so the ones stay the ones when 99 becomes 100.
          <Wheel key={digits.length - index} digit={Number(digit)} />
        ))}
      </span>
    </>
  );
}
