// The word filter: catches obvious abuse instantly and without any outside service.
// moderate.ts runs it on every chat message before asking the AI, and relies on it alone
// when the AI cannot be reached.
// Critical rule: only list what is abusive in every context. Cricket talk is full of
// "killing it", "smashed him" and "what a bomb", and those fans must not be blocked.
// Anything that depends on context is left to the AI.

const PROFANITY = [
  'f(?:[u*v]c?|c)k\\w*',
  'motherf\\w*',
  '(?:bull)?shit(?:ty|s|head)?',
  'bitch(?:es|y)?',
  'bastards?',
  'assholes?',
  'arseholes?',
  'cunts?',
  'dickheads?',
  'whores?',
  'sluts?',
  'wankers?',
  // Hindi, as fans type it on an English keyboard
  'chu+ti?ya\\w*',
  'chu+tiye',
  'ma+da+r?cho+d\\w*',
  'be?he?ncho+d\\w*',
  'bho+sa?di\\w*',
  'ga+ndu',
  'randi',
  'hara+mi',
  'hara+mza+d\\w*',
  // and in Devanagari
  'चूतिया',
  'मादरचोद',
  'बहनचोद',
  'भेनचोद',
  'भोसड़ी\\S*',
  'गांडू',
  'हरामी',
  'रंडी',
];

const SLURS = [
  'nigg(?:er|a)s?',
  'fag(?:got)?s?',
  'pakis?',
  'chinkis?',
  'chinks?',
  'kikes?',
  'tranny',
  'trannies',
  'retard(?:s|ed)?',
  'katu?wa\\w*',
];

// Telling people to leave the country is aimed at who they are, not at what they said.
const EXPULSION = [
  'get (?:the \\w+ )?out of (?:the|this|our|my) country',
  'go back to (?:your|ur) (?:own )?country',
  '(?:desh|mulk) se (?:nikl\\w*|nikal\\w*|bhag\\w*)',
  'nikal ja\\w* (?:is|hamare|humare|mere) (?:desh|mulk)\\w*',
  '(?:desh|mulk) (?:pe|par) bojh',
];

// "I will kill you" is a threat, "this suspense will kill you" is not. So most patterns
// need a person who threatens and a person who is threatened.
const THREATS = [
  "(?:i|we)(?: am|'?m|'?ll| will| wil)?(?: going to| gonna)? (?:kill|murder|stab|shoot|rape|hurt|burn) (?:you|u|your|ur)",
  '(?:kill|hang) (?:yourself|urself|yourselves)',
  'kys',
  'go (?:and )?die',
  '(?:hope|wish) (?:you|u|your family) (?:die|dies|get killed)',
  'you (?:should|must|deserve to) die',
  'rap(?:e|ed|ing) (?:you|u|her|him|them|your|ur)',
  'ja+n se ma+r\\w*',
  'ma+r da+lu?n?ga',
];

// Calling a shot stupid is an opinion, calling "you" stupid is an attack on another fan. So
// an insult counts only when it directly follows "you" or "tu", with nothing in between
// but filler such as "are such a complete".
const FILLER =
  "(?: are| r|'re| all| an?| such| so| really| just| nothing but| complete| total| absolute| bloody| big| fat| ugly| stupid| dumb| pathetic| worthless| useless| ekdum| bilkul| bahut| ek| sab| ho| hai)*";
const INSULTS = [
  `(?:you|u|ya)${FILLER} (?:idiots?|morons?|losers?|stupid|dumb|pathetic|worthless|useless|trash|garbage|scum|filth|pigs?|dogs?|clowns?|disgusting|a disgrace)`,
  // "your an idiot", a common way to write "you're". Without the "a" it could be about something
  // that belongs to somebody: "your useless team" is an opinion.
  '(?:your|ur) (?:such )?an? (?:\\w+ )?(?:idiot|moron|loser|clown|pig|dog|disgrace)',
  'shut up,? (?:you )?(?:\\w+ )?(?:idiot|moron|loser|clown)',
  // "tum jaise log ... gandagi": people like you are filth.
  '(?:tu|tum|tumhare|tere|aap|un) (?:log |logon )?jais[ei] (?:\\p{L}+ ){0,6}(?:gandagi|gande|kachra|kachre|kooda|bojh|keed[ae]|ghatiya|nikamm[ae])',
  `(?:tu|tum|tera|teri|abe|oye)${FILLER} (?:nikamm[ae]|ghatiya|bewakoof|bevkoof|gadh[ae]|kutt[ae]|kamin[ae]|suar|pagal)`,
];

// Matches whole words only, so "Scunthorpe" and "class" pass. The usual \b cannot do this
// because it only knows English letters; \p{L} covers letters of every script, and \p{M}
// the vowel signs that Hindi attaches to them.
function toWholeWordPattern(alternatives: string[]): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${alternatives.join('|')})(?![\\p{L}\\p{M}\\p{N}])`, 'u');
}

const RULES = [
  { pattern: toWholeWordPattern(THREATS), reason: 'Threats are not allowed.' },
  { pattern: toWholeWordPattern([...SLURS, ...EXPULSION]), reason: 'Hate speech is not allowed.' },
  { pattern: toWholeWordPattern(INSULTS), reason: 'Please do not insult other fans.' },
  { pattern: toWholeWordPattern(PROFANITY), reason: 'Please keep the language clean.' },
];

const LOOKALIKES: Record<string, string> = {
  '@': 'a',
  '4': 'a',
  '3': 'e',
  '1': 'i',
  '!': 'i',
  '0': 'o',
  $: 's',
  '5': 's',
  '7': 't',
};

/** Undoes the common ways of hiding a word, so the patterns only need the plain spelling. */
function revealHiddenWords(text: string): string {
  return (
    text
      // NFKD turns fancy letters into plain ones and splits "é" into "e" and an accent,
      // which the next line removes.
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      // Invisible characters placed inside a word.
      .replace(/[\u200b-\u200f\ufeff]/g, '')
      .replace(/’/g, "'")
      .toLowerCase()
      // Look-alikes count only next to a letter: "sh1t" is a word, "150" is a score.
      .replace(/(?<=[a-z])[@431!0$57]+(?=[a-z])|[@$](?=[a-z])/g, (symbols) =>
        [...symbols].map((symbol) => LOOKALIKES[symbol] ?? symbol).join(''),
      )
      // "f u c k" and "f.u.c.k": three or more single letters in a row become one word.
      .replace(/(?<![\p{L}\p{M}\p{N}])(?:\p{L}[\s._-]+){2,}\p{L}(?![\p{L}\p{M}\p{N}])/gu, (letters) =>
        letters.replace(/[\s._-]+/g, ''),
      )
      // "fuuuuck" becomes "fuck". Double letters are normal spelling and stay.
      .replace(/(\p{L})\1{2,}/gu, '$1')
      .replace(/\s+/g, ' ')
  );
}

/** Returns the reason a message is blocked, or undefined if no rule matches. */
export function findBlockedContent(text: string): string | undefined {
  const plainText = revealHiddenWords(text);
  return RULES.find((rule) => rule.pattern.test(plainText))?.reason;
}
