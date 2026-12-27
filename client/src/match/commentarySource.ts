// Tells the two kinds of commentary apart. Gemini writes a line for as many balls as its quota
// allows; the others get a line from a template. Only the first kind is marked "AI" in the
// feed, because marking a template as AI would not be true.
// Critical rule: the server does not say which kind a line is, so the wording decides. These
// patterns are the templates in server/src/ai/commentary.ts (writeTemplateLine). If a template
// changes there, it has to change here too.
const TEMPLATE_LINES = [
  /^OUT! .+ (?:is caught off the bowling of .+|lbw|is run out|is stumped off .+)\.$/,
  /^OUT! \S+ \S+ bowls \S+ \S+\.$/,
  /^Wide from .+ to the total\.$/,
  /^No-ball from .+ off the bat\.$/,
  /^\d+ (?:leg )?byes? off .+\.$/,
  /^SIX! \S+ \S+ (?:launches|takes on) \S+ \S+\.$/,
  /^FOUR(?:! \S+ \S+ finds the rope off| to \S+ \S+ off) \S+ \S+\.$/,
  /^\S+ \S+ to \S+ \S+, no run\.$/,
  /^Dot ball from \S+ \S+ to \S+ \S+\.$/,
  /^\S+ \S+ takes \d+ runs? off \S+ \S+\.$/,
  /^\d+ runs? to \S+ \S+\.$/,
];

/** True unless the line is one of our own templates. */
export function isWrittenByAi(commentary: string): boolean {
  return !TEMPLATE_LINES.some((pattern) => pattern.test(commentary));
}
