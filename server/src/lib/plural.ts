// Small wording helper for every sentence we write ourselves: "1 run", "2 runs".
// The template commentary, the answers without AI and the innings summary use it.
// Critical rule: it only adds an "s". That is right for every word we count (run, ball, wicket, bye),
// but it would not be for "century".
export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}
