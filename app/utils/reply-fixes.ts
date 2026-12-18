/**
 * Corrects a support agent's reply with word lists and rules. It uses no AI
 * model, makes no request and has no limit. Spelling mistakes are found by
 * Harper (see grammar.ts); this file decides what the word was meant to be.
 */
import { editDistance, hasMissingLetters } from "./edit-distance";

/** Chat shorthand and misspellings too far from the real word to guess. */
const SHORTHAND: Record<string, string> = {
  u: "you", ur: "your", r: "are", y: "why", hw: "how", hv: "have", hav: "have",
  pls: "please", plz: "please", plss: "please", pl: "please", thx: "thanks",
  thnx: "thanks", thnks: "thanks", tnx: "thanks", thnk: "thank", ty: "thank you",
  becoz: "because", bcoz: "because", bcz: "because", coz: "because", cuz: "because",
  bcos: "because", msg: "message", msgs: "messages", acc: "account", acct: "account",
  tmrw: "tomorrow", tmr: "tomorrow", tommorow: "tomorrow", tomorow: "tomorrow",
  tommorrow: "tomorrow", ss: "screenshot", wat: "what", wht: "what", wen: "when",
  whn: "when", whr: "where", abt: "about", b4: "before", gr8: "great", nd: "and",
  wl: "will", wil: "will", cn: "can", cnt: "can't", dnt: "don't", dont: "don't",
  doesnt: "doesn't", didnt: "didn't", cant: "can't", wont: "won't", isnt: "isn't",
  wasnt: "wasn't", arent: "aren't", havent: "haven't", hasnt: "hasn't",
  couldnt: "couldn't", wouldnt: "wouldn't", shouldnt: "shouldn't", im: "I'm",
  ive: "I've", youre: "you're", thats: "that's", whats: "what's", theres: "there's",
  wanna: "want to", gonna: "going to", gotta: "have to", kindly: "please",
  alot: "a lot", asap: "as soon as possible", btw: "by the way", info: "information",
  rply: "reply", chk: "check", wid: "with", dis: "this", dat: "that", shud: "should",
  wud: "would", cud: "could", nw: "now", ok: "OK", okay: "OK", sry: "sorry", hlp: "help",
  wich: "which", whch: "which", helo: "hello", hlo: "hello", mam: "ma'am", thankyou: "thank you", recieve: "receive", frm: "from", fr: "for", bt: "but", shopfy: "Shopify",
};

/** Words support replies use, most common first. Ties go to the earlier word. */
const SUPPORT_WORDS = `you the to your is and it can we have for in this that please will
how are not with from now on help i my be if at or was what when where why here there
check thanks thank hello sorry again issue problem fix fixed work working add added
campaign campaigns donation donations donate donor donors widget theme cart product page
store shop settings save saved change changes plan order orders refund refunded receipt
receipts email emails customer customers payment payments recurring subscription block
button click open select choose enable enabled disable disabled update updated upgrade
send sent receive received show showing see screenshot screen error message reply team
support contact account amount money bank card days day hours hour minutes week today
tomorrow yesterday soon already still also then after before because about but just need
want know let make made take takes time back able any all some more new old first last
next same other another different wrong right correct correctly install installed
uninstall refresh reload clear cache browser mobile phone desktop website link code
editor section template image logo title description goal progress bar portion sale
round roundup checkout monthly weekly percent percentage fixed free trial price pricing
billing charge charged cancel cancelled pause paused active inactive status activity
export download upload file report reports track tracking export date year month access
permission login password details information question questions answer look looking
looked wait waiting apologize apologies inconvenience delay delayed understand confirm
confirmed resolve resolved investigate investigating happy glad welcome kind regards
best hear hearing reaching patience appreciate appears appear visible hidden missing
found find finding tried trying try step steps following follow below above screen
Shopify once until while during every each only very much many few could would should
does did do done don't doesn't didn't can't won't isn't has had were been being get
getting got give given go going gone come coming came use used using call called ask
asked asking tell told provide provided share shared attach attached test tested testing
version app application feature features option options setup configure configuration
dashboard automatically manually immediately usually definitely unfortunately currently
recently successfully properly available possible necessary separate address business
process processed processing transaction transfer transferred deposit payout tax name
number quickly instead without within between through against later early always never`
  .split(/\s+/);

/** base, past, past participle, -ing. */
const VERBS = `add added added adding;approve approved approved approving;
ask asked asked asking;attach attached attached attaching;cancel cancelled cancelled cancelling;
change changed changed changing;charge charged charged charging;check checked checked checking;
choose chose chosen choosing;clear cleared cleared clearing;click clicked clicked clicking;
configure configured configured configuring;confirm confirmed confirmed confirming;
contact contacted contacted contacting;create created created creating;delete deleted deleted deleting;
disable disabled disabled disabling;do did done doing;download downloaded downloaded downloading;
enable enabled enabled enabling;expire expired expired expiring;fail failed failed failing;find found found finding;fix fixed fixed fixing;
forward forwarded forwarded forwarding;get got got getting;give gave given giving;
go went gone going;help helped helped helping;install installed installed installing;
investigate investigated investigated investigating;know knew known knowing;let let let letting;look looked looked looking;
make made made making;open opened opened opening;pause paused paused pausing;
process processed processed processing;provide provided provided providing;reach reached reached reaching;
receive received received receiving;refresh refreshed refreshed refreshing;refund refunded refunded refunding;
remove removed removed removing;reply replied replied replying;resolve resolved resolved resolving;
save saved saved saving;see saw seen seeing;select selected selected selecting;send sent sent sending;
share shared shared sharing;show showed shown showing;solve solved solved solving;
take took taken taking;tell told told telling;test tested tested testing;try tried tried trying;
understand understood understood understanding;
uninstall uninstalled uninstalled uninstalling;update updated updated updating;
upgrade upgraded upgraded upgrading;upload uploaded uploaded uploading;use used used using;
wait waited waited waiting;work worked worked working`
  .split(";")
  .map((line) => {
    const [base, past, participle, ing] = line.trim().split(/\s+/);
    const third = /(s|x|ch|sh|o)$/.test(base)
      ? `${base}es`
      : /[^aeiou]y$/.test(base)
        ? `${base.slice(0, -1)}ies`
        : `${base}s`;
    return { base, past, participle, ing, third };
  });

/** Also everyday nouns, so "we have change" may be missing "a", not "-ed". */
const ALSO_NOUNS = new Set([
  "change", "charge", "check", "contact", "download", "fix", "forward", "help",
  "look", "pause", "process", "refund", "reply", "share", "show", "test", "try",
  "update", "upgrade", "upload", "use", "wait", "work", "open", "clear",
]);

type VerbForm = "base" | "participle" | "ing";
const verbByForm = new Map(
  VERBS.flatMap((verb) =>
    [verb.base, verb.past, verb.participle, verb.ing, verb.third].map(
      (form) => [form, verb] as const,
    ),
  ),
);

function toForm(word: string, form: VerbForm) {
  return verbByForm.get(word.toLowerCase())?.[form] ?? word;
}

/**
 * Whole sentences agents write often. When a reply has exactly these words in
 * the wrong order, this order is used.
 */
const COMMON_SENTENCES = [
  "how can I help you", "how can I help you today", "how may I help you",
  "what can I do for you", "how are you",
  "I can help you with that", "I will help you with that", "I am here to help",
  "please let me know", "let me know if you need anything else",
  "is there anything else I can help you with", "please check now",
  "please check again", "can you send me a screenshot",
  "can you please send me a screenshot", "can you please share a screenshot",
  "can you share a screenshot", "please send me a screenshot",
  "what is the issue", "what issue are you facing", "what is the problem",
  "what problem are you facing", "when did this start", "where do you see this",
  "I will check this", "I will check and let you know", "we will check this",
  "we will check and let you know", "we are looking into this",
  "we are working on it", "it is working now",
  "the issue is fixed now", "your issue is fixed", "thank you for your patience",
  "thanks for your patience", "sorry for the delay", "sorry for the inconvenience",
  "thank you for contacting us", "thanks for reaching out",
].map((sentence) => ({ sentence, key: wordKey(sentence) }));

function wordKey(text: string) {
  return (text.toLowerCase().match(/[a-z']+/g) ?? []).sort().join(" ");
}

const LINK_OR_EMAIL = /(https?:\/\/[^\s<>"]*[\w/]|[\w.+-]+@[\w-]+\.[\w.-]*\w)/;

/** Runs `fix` on everything except links and emails. */
function outsideLinks(text: string, fix: (part: string) => string) {
  return text
    .split(LINK_OR_EMAIL)
    .map((part, index) => (index % 2 ? part : fix(part)))
    .join("");
}

function matchCase(original: string, replacement: string) {
  return /^[A-Z]/.test(original)
    ? replacement[0].toUpperCase() + replacement.slice(1)
    : replacement;
}

export function expandShorthand(text: string) {
  return outsideLinks(text, (part) =>
    part
      .replace(/[A-Za-z][A-Za-z0-9']*/g, (word) => {
        const key = word.toLowerCase();
        return Object.hasOwn(SHORTHAND, key)
          ? matchCase(word, SHORTHAND[key])
          : word;
      })
      .replace(/\bplease please\b/gi, "please"),
  );
}

/** Capitalizes each sentence, so Harper sees its first word as a normal word. */
export function capitalizeSentences(text: string) {
  return text.replace(/(^|[.!?]\s+|\n\s*)([a-z])(?!\w*:\/\/|[\w.+-]*@)/g, (_all, before, letter) => before + letter.toUpperCase());
}

/** True when the word at `start` is probably a name and must stay as typed. */
export function mayBeName(text: string, start: number) {
  const before = text.slice(0, start);
  if (/\b(?:hi|hello|hey|helo|dear|mr|mrs|ms|regards|thanks),? +$/i.test(before)) {
    return !/^(?:sir|madam)\b/i.test(text.slice(start));
  }
  const startsSentence = /(?:^|[.!?]\s+|\n\s*)$/.test(before);
  return /^[A-Z]/.test(text.slice(start)) && !startsSentence;
}

/** The word a misspelling was most likely meant to be, or null if unclear. */
export function guessWord(misspelled: string, suggestions: string[]) {
  const word = misspelled.toLowerCase();
  let best: { known: string; distance: number } | null = null;
  for (const known of SUPPORT_WORDS) {
    const lower = known.toLowerCase();
    if (known.length < 3 || Math.abs(lower.length - word.length) > 2) continue;
    let distance = editDistance(word, lower);
    if (distance > 1 && hasMissingLetters(word, lower)) distance = 1.5;
    const limit = word.length >= 7 ? 2 : word.length >= 4 ? 1.5 : 1;
    if (distance <= limit && (!best || distance < best.distance)) {
      best = { known, distance };
    }
  }
  const guess =
    best?.known ??
    suggestions.find(
      (item) =>
        word.length >= 4 &&
        !item.includes(" ") &&
        editDistance(word, item.toLowerCase()) === 1,
    );
  return guess ? matchCase(misspelled, guess) : null;
}

const ANY_VERB = [...verbByForm.keys()].sort((a, b) => b.length - a.length).join("|");
const BASE_VERB = VERBS.map(({ base }) => base).join("|");
const MODAL = "can|could|will|would|should|may|might|must|do|does|did|can't|cannot|couldn't|won't|wouldn't|shouldn't|don't|doesn't|didn't";
const ADVERB = "(?:(?:not|also|just|already|now|still|please|kindly|then|soon) )?";
const OBJECT = "(?= (?:the|your|this|that|these|it|them|our|you|a|an)\\b)";

const COUNTABLE = "donation|campaign|order|email|receipt|customer|donor|payment|setting|widget|block|product|page|plan|report";
const THING = "widget|campaign|app|block|button|page|email|receipt|image|logo|payment|donation|order|customer|store|theme|card|plan";

const GRAMMAR_RULES: [RegExp, string | ((...match: string[]) => string)][] = [
  // "can help i you" -> "can I help you"
  [new RegExp(`\\b(can|could|may|should|will) (${BASE_VERB}) (i|we) (you|with)\\b`, "gi"), "$1 $3 $2 $4"],
  // "how i can help" -> "how can I help"
  [/^((?:hi|hello|hey|dear)?,? ?)(how|what|when|where|why) (i|we|you) (can|could|should|may|will|are)\b/gim, "$1$2 $4 $3"],
  [/\brevert (?:back )?(?:to )?you\b/gi, "get back to you"],
  [/\b(get|reply|respond) (?:back )?to you (?:by|on|till) (today|tomorrow|monday|tuesday|wednesday|thursday|friday)\b/gi, "$1 back to you by $2"],
  [/\breply back to you\b/gi, "get back to you"],
  [/\bi am agree\b/gi, "I agree"],
  [/\b(i|we|you|they) (?:am|are) (?=know\b)/gi, "$1 "],
  [/\bplease to\b/gi, "please"],
  [/\bscreen shot/gi, "screenshot"],
  [/\bits (?=not|working|a|the|possible|because|ok|done|fixed|showing)\b/gi, "it's "],
  [/\b(in|on) (?:the )?(free|advanced|pro) plan\b/gi, "on the $2 plan"],
  [new RegExp(`\\b(all|many|few|several) (?:of )?(${COUNTABLE})\\b`, "gi"), "$1 $2s"],
  [new RegExp(`\\b(${THING}) don't\\b`, "gi"), "$1 doesn't"],
  // "widget not showing" -> "widget is not showing"
  [new RegExp(`\\b(${THING}|it) not (working|showing|loading|appearing|opening|visible)\\b`, "gi"), "$1 is not $2"],
  [/\brefund takes?\b/gi, "refunds take"],
  [/\bthere (?=(?:monthly |weekly |own |recurring )?(?:donation|email|account|card|store|order|subscription|payment|plan)s?\b)/gi, "their "],
  [/\bonce it (?:is )?(fix|resolve|update|complete)d?\b/gi, (_all, verb) => `once it is ${verb.toLowerCase()}${verb.endsWith("e") ? "d" : "ed"}`],
  [/\b(which \w+) have\b/gi, "$1 has"],
  [/\b(need|needs|have|on) (advanced|pro|free) plan\b/gi, "$1 the $2 plan"],
  [/\b(if|when|because) it (work|show|appear|load|happen|open)\b/gi, "$1 it $2s"],
  [/\b(thank you|thanks) for (wait|contact|reach)\b/gi, "$1 for $2ing"],
  // "what you see" -> "what do you see", but not "what you see is normal"
  [/^(what|where|when|how) (you|we|i) (see|get|need|want|mean)\b(?!.*\b(?:is|are|will)\b)/gim, "$1 do $2 $3"],
  // "money come back" -> "money comes back", unless a word before it needs the base form
  [
    new RegExp(`^((?:(?!\\b(?:${MODAL}|make|makes|let|help|see|to)\\b).)*\\b(?:${THING}|money|it)) (come|take|show|work|appear|load|open|go|need|get)\\b`, "gim"),
    (_all, before, verb) => `${before} ${verb === "go" ? "goes" : `${verb}s`}`,
  ],
  // Two sentences run together.
  [/\b(theme|now|issue|it|this|cart|page|done|fixed|updated|settings) please (?=[a-z])/gi, "$1. Please "],
  [/\b(now|fixed|resolved|updated|added|enabled|refunded|issue|problem) you can (?=[a-z])/gi, "$1. You can "],
  [/(\b(?:understand|issue|problem|error|it|this|now|working|showing)) (can|could) you (?=[a-z])/gi, (_all, before, modal) => `${before}. ${modal === "can" ? "Can" : "Could"} you `],
  [/\bdiscuss about\b/gi, "discuss"],
  [/\bmore better\b/gi, "better"],
  [/\b(i|we|you|they) has\b/gi, "$1 have"],
  [/\b(we|you|they) is\b/gi, "$1 are"],
  [/\b(we|you|they) was\b/gi, "$1 were"],
  [/\bi (?:is|are)\b/gi, "I am"],
  [/\b(he|she|it) have\b/gi, "$1 has"],
  [/\b(he|she|it) are\b/gi, "$1 is"],
  [/\b(he|she|it) don't\b/gi, "$1 doesn't"],
  // "can you checks", "didn't received", "will fixed"
  [
    new RegExp(`\\b(${MODAL}) ((?:(?:i|we|you|they|he|she|it) )?${ADVERB})(${ANY_VERB})\\b`, "gi"),
    (_all, modal, middle, verb) => `${modal} ${middle}${toForm(verb, "base")}`,
  ],
  // "to checks" -> "to check"
  [
    new RegExp(`\\b(need|needs|want|wants|try|trying|able|have|has|how|please|unable) to (${ANY_VERB})\\b`, "gi"),
    (_all, lead, verb) => `${lead} to ${toForm(verb, "base")}`,
  ],
  // "please checked" -> "please check"
  [
    new RegExp(`\\b(please) (${ANY_VERB})\\b`, "gi"),
    (_all, lead, verb) => `${lead} ${toForm(verb, "base")}`,
  ],
  // "we are check the issue" -> "we are checking the issue"
  [
    new RegExp(`\\b(i am|i'm|we are|we're|they are) (${ADVERB})(${BASE_VERB})\\b(?= (?:the|your|this|that|these|it|them|our|you|on|into|for|with)\\b)`, "gi"),
    (_all, lead, middle, verb) => `${lead} ${middle}${toForm(verb, "ing")}`,
  ],
  // "we have fix the issue" -> "we have fixed the issue"
  [
    new RegExp(`\\b(have|has|had|i've|we've) (${ADVERB})(${BASE_VERB})\\b${OBJECT}`, "gi"),
    (_all, lead, middle, verb) => `${lead} ${middle}${toForm(verb, "participle")}`,
  ],
  [
    new RegExp(`\\b(have|has|had|i've|we've|been) (${ADVERB})(${BASE_VERB})\\b`, "gi"),
    (all, lead, middle, verb) =>
      ALSO_NOUNS.has(verb.toLowerCase()) && !middle && lead.toLowerCase() !== "been"
        ? all
        : `${lead} ${middle}${toForm(verb, "participle")}`,
  ],
  // "is not work" -> "is not working"
  [
    /\b(is|are|was|were|am) ((?:not |still |now |also )*)(work|show|appear|load|open|happen)\b(?! (?:the|your|to))/gi,
    (_all, lead, middle, verb) => `${lead} ${middle}${verb}ing`,
  ],
  // "is refund now", "is not add in theme" -> "is refunded", "is not added"
  [
    new RegExp(`\\b(is|are|was|were|be) (${ADVERB})(${BASE_VERB})\\b(?=$|[.,!?;]| (?:in|on|to|from|by|now|already|and|but|today|yesterday|successfully|properly|correctly|due|for|within)\\b)`, "gim"),
    (_all, lead, middle, verb) => `${lead} ${middle}${toForm(verb, "participle")}`,
  ],
  [/\b(added|add|adding) (it |the \w+ |your \w+ )?in (theme|the theme|your theme|cart|the cart|your cart)\b/gi, "$1 $2to $3"],
  [/\b(in|to|from|on) (theme|cart page|product page|dashboard|theme editor|bank account|same account)\b/gi, "$1 the $2"],
  [/\b(sorry|apologies) for (delay|inconvenience|trouble|confusion|late reply)\b/gi, "$1 for the $2"],
  [/\bsend (?:me )?(screenshot)\b/gi, "send me a $1"],
  [/\b(share|attach|provide) (screenshot)\b/gi, "$1 a $2"],
  [/\b(fix|fixed|resolved|resolve|check|checking|investigating) (issue|problem|error)\b/gi, "$1 the $2"],
  [/\b(\d+) (day|hour|minute|week|month)\b(?! (?:trial|plan|free|period))/gi, (all, n, unit) => (n === "1" ? all : `${n} ${unit}s`)],
];

const JUST_A_GREETING = /^(?:hi|hello|hey|dear|thanks|regards),? \w+$/i;
const QUESTION = /^(?:(?:hi|hello|hey)\b[^,]{0,20}, )?(?:how|what(?! (?:i|we|you|they)\b)|when|where|why|which|who|can (?:i|you|we)|could (?:i|you|we)|would you|do you|did you|does|is (?:it|there|this|that)|are you|have you|may i)\b/i;

const PRONOUN = "i|we|you|it|this|that|he|she|they|there";
const STARTS_NORMALLY = new RegExp(
  `^(?:(?:${PRONOUN}) (?:${MODAL}|am|is|are|was|were|have|has|had)|(?:${MODAL}|am|is|are|was|were|have|has|had) (?:${PRONOUN}))\\b`,
  "i",
);

function fixSentence(sentence: string) {
  let text = sentence.trim();
  for (const [pattern, replacement] of GRAMMAR_RULES) {
    text = text.replace(pattern, replacement as string);
  }

  // "Hi sonali how are you" -> "Hi Sonali, how are you"
  text = text.replace(
    /^(hi|hello|hey|dear) (?!there\b|sir\b|madam\b|team\b|how\b|what\b|can\b|your?\b|we\b|i\b|please\b|thanks?\b|sorry\b|the\b)([a-z]+),? (?=(?:how|what|when|where|why|please|thanks|thank|can|could|we|i|your|you|the|sorry)\b)/i,
    (_all, hello, name) => `${hello} ${name[0].toUpperCase()}${name.slice(1)}, `,
  );
  const greeting = /^(hi|hello|hey)(?: (there|sir|madam|ma'am|team))?,? +(?=\S)/i.exec(text);
  const opening = greeting
    ? `${greeting[1]}${greeting[2] ? ` ${greeting[2]}` : ""}, `
    : "";
  const rest = greeting ? text.slice(greeting[0].length) : text;
  const key = wordKey(rest);
  const ending = /[.!?]+$/.exec(rest)?.[0] ?? "";
  // "You can check now" and "Can you check now" have the same words, so only
  // reorder a reply that doesn't already start like a normal sentence.
  const common = STARTS_NORMALLY.test(rest)
    ? undefined
    : COMMON_SENTENCES.find((item) => item.key === key);
  // Without a known sentence, "Hi Sonali" must stay as it is.
  if (common) text = `${opening}${common.sentence}${ending}`;
  else if (greeting && !/^[a-z']+, /i.test(rest) && (greeting[2] || /^(how|what|when|where|why|please|thanks|thank|can|could|we|i|your|the|sorry)\b/i.test(rest))) {
    text = opening + rest;
  }

  text = text.replace(/\bi\b(?!\.e\.)/g, "I").replace(/\bshopify\b/g, "Shopify");
  if (!/^https?:/.test(text)) text = text.replace(/^[a-z]/, (c) => c.toUpperCase());
  if (/[\w)"']$/.test(text) && !/https?:\S+$/.test(text)) {
    text += QUESTION.test(text) ? "?" : text.includes(" ") && !JUST_A_GREETING.test(text) ? "." : "";
  } else if (/[^.]\.$/.test(text) && QUESTION.test(text)) {
    text = text.replace(/\.$/, "?");
  }
  return text;
}

/** Grammar, word order, capitals and punctuation for already-spelled text. */
export function fixSentences(text: string) {
  return text
    .split("\n")
    .map((line) => {
      if (!line.trim()) return line;
      const links: string[] = [];
      const masked = line
        .replace(new RegExp(LINK_OR_EMAIL, "g"), (link) => `LINK${links.push(link)}X`)
        .replace(/[ \t]+/g, " ")
        .replace(/ +([,.!?;:])/g, "$1")
        .replace(/([a-z]),(?=[A-Za-z])/g, "$1, ");
      return masked
        .split(/(?<=[.!?]) +/)
        .map(fixSentence)
        .join(" ")
        .split(/(?<=[.!?]) +/)
        .map(fixSentence)
        .join(" ")
        .replace(/LINK(\d+)X/g, (_marker, n) => links[n - 1]);
    })
    .join("\n");
}
