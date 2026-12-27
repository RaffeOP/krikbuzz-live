// A last check on what the AI wrote, done by code and not by another AI.
// askMatch.ts, commentary.ts and inningsSummary.ts run it on every answer before a fan can
// see it.
// Critical rule: every number in an answer must also be in the data the AI was given. The
// instructions already demand that, but instructions are a request. This is the enforcement.

const SMALL_NUMBERS =
  'two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');

const NUMBER_WORDS = new Map([
  // "one" alone is missing on purpose. In "the only one left" it is not a number.
  ...SMALL_NUMBERS.map((word, index): [string, number] => [word, index + 2]),
  ...TENS.map((word, index): [string, number] => [word, (index + 2) * 10]),
  ['hundred', 100],
]);

// "fifty", "fifty-two" and "fifty two". The second part can only be a single digit.
const WRITTEN_NUMBER = new RegExp(
  `\\b(?:(${TENS.join('|')})[- ](one|${SMALL_NUMBERS.slice(0, 8).join('|')})|(${[...NUMBER_WORDS.keys()].join('|')}))\\b`,
  'gi',
);

// Hindi has digits of its own, from ० to ९. They stand in a row in Unicode, so the distance to
// the first one is the value.
const DEVANAGARI_ZERO = 0x0966;

/** Rewrites "fifty-two" and "५२" as "52". Otherwise a made-up number could hide in a spelling. */
function useDigits(text: string): string {
  return text
    .replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - DEVANAGARI_ZERO))
    .replace(WRITTEN_NUMBER, (_match, tens?: string, unit?: string, single?: string) => {
      const valueOf = (word = '') => NUMBER_WORDS.get(word.toLowerCase()) ?? 1;
      return String(tens ? valueOf(tens) + valueOf(unit) : valueOf(single));
    });
}

/**
 * Returns the numbers in `text` that do not appear anywhere in `data`. Anything in the list
 * means the AI made up a number or did its own arithmetic, and the text must not be used.
 *
 * It cannot notice a real number attached to the wrong player. That is why the data has the
 * totals, rates and "top" players worked out already: the AI only has to look them up.
 */
export function findInventedNumbers(text: string, data: unknown): number[] {
  // Ids and seq numbers are not cricket facts. Left in, they would make almost any number
  // look familiar.
  const facts = JSON.stringify(data, (key, value: unknown) =>
    key === 'id' || key === 'seq' ? undefined : value,
  );

  // \p{Nd} is every digit of every script. Those we cannot read, such as Bengali ones, become
  // NaN, which is never in the data, so such an answer is refused. Comparing as numbers makes
  // "8.50" in an answer match 8.5 in the data.
  const extractNumbers = (source: string): number[] =>
    (source.match(/\p{Nd}+(?:\.\p{Nd}+)?/gu) ?? []).map(Number);

  const knownNumbers = new Set(extractNumbers(facts));
  return extractNumbers(useDigits(text)).filter((number) => !knownNumbers.has(number));
}
