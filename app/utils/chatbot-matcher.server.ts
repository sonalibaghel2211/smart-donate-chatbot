import { editDistance, hasMissingLetters } from "./edit-distance";
import { HELP_ARTICLES, UNCOVERED_QUESTIONS } from "./chatbot-help.server";

const EMBEDDING_MODEL = "Xenova/all-MiniLM-L6-v2";
const MODEL_CACHE_DIR = "app_data/chatbot-models";
const RETRY_AFTER_FAILURE_MS = 10 * 60 * 1000;
const MATCH_WAIT_MS = 3_000;
const EMBED_BATCH_SIZE = 32;

/**
 * A written answer needs a strong match, or a fair match that is well ahead of
 * every other article. Loosening these trades AI requests for wrong answers.
 */
function isClearMatch(score: number, lead: number) {
  return (score >= 0.75 && lead >= 0.05) || (score >= 0.45 && lead >= 0.12);
}
/** Below this, nothing in the help library is about the question. */
export const SEARCH_MIN_SCORE = 0.35;
const SEARCH_RESULT_COUNT = 5;

export type Embed = (texts: string[]) => Promise<number[][]>;

/** Articles ranked by similarity. A null id means an uncovered topic. */
export type RankedArticle = { id: string | null; score: number };

export type HelpMatch =
  /** One article clearly answers the question. */
  | { kind: "answer"; articleIds: string[] }
  /** These articles are related, but none is a clear answer. */
  | { kind: "search"; articleIds: string[] }
  /** Nothing in the library covers the question. */
  | { kind: "uncovered"; articleIds: string[] };

function normalize(text: string) {
  return text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const indexedQuestions: { id: string | null; text: string }[] = [
  ...Object.entries(HELP_ARTICLES).flatMap(([id, { questions }]) =>
    questions.map((question) => ({ id, text: normalize(question) })),
  ),
  ...UNCOVERED_QUESTIONS.map((question) => ({
    id: null,
    text: normalize(question),
  })),
];

const vocabulary = new Set(
  indexedQuestions.flatMap(({ text }) =>
    text.split(" ").filter((word) => word.length >= 5),
  ),
);

/** Normalizes and repairs small typos in words the assistant knows. */
export function cleanQuestion(text: string) {
  return normalize(text)
    .split(" ")
    .map((word) => {
      if (word.length < 5 || vocabulary.has(word)) return word;
      for (const known of vocabulary) {
        if (
          Math.abs(known.length - word.length) <= 1 &&
          editDistance(word, known) === 1
        ) {
          return known;
        }
      }
      for (const known of vocabulary) {
        if (hasMissingLetters(word, known)) return known;
      }
      return word;
    })
    .join(" ");
}

const exactMatches = new Map(
  indexedQuestions.flatMap(({ id, text }) => (id ? [[text, id] as const] : [])),
);

function dot(a: number[], b: number[]) {
  let total = 0;
  for (let i = 0; i < a.length; i += 1) total += a[i] * b[i];
  return total;
}

function rankByBestQuestion(scoreOf: (index: number) => number) {
  const best = new Map<string | null, number>();
  indexedQuestions.forEach(({ id }, index) => {
    const score = scoreOf(index);
    if (score > (best.get(id) ?? -1)) best.set(id, score);
  });
  return [...best]
    .map(([id, score]): RankedArticle => ({ id, score }))
    .sort((a, b) => b.score - a.score);
}

export async function createRanker(embed: Embed) {
  const vectors: number[][] = [];
  for (let i = 0; i < indexedQuestions.length; i += EMBED_BATCH_SIZE) {
    const batch = indexedQuestions.slice(i, i + EMBED_BATCH_SIZE);
    vectors.push(...(await embed(batch.map(({ text }) => text))));
  }
  return async (message: string) => {
    const [vector] = await embed([cleanQuestion(message)]);
    return rankByBestQuestion((index) => dot(vector, vectors[index]));
  };
}

const COMMON_WORDS = new Set(
  "a an and are as at be by can do does for from get have how i in is it me my of on or our so that the this to up was we what when where which who why will with you your".split(
    " ",
  ),
);

function keywords(text: string) {
  return new Set(
    cleanQuestion(text)
      .split(" ")
      .filter((word) => word && !COMMON_WORDS.has(word))
      .map((word) => word.replace(/(?:ing|ed|es|s)$/, "")),
  );
}

/** Used when the local model can't load. Good enough to choose AI context. */
export function rankByKeywords(message: string) {
  const asked = keywords(message);
  return rankByBestQuestion((index) => {
    const known = keywords(indexedQuestions[index].text);
    const shared = [...asked].filter((word) => known.has(word)).length;
    return shared ? shared / Math.sqrt(asked.size * known.size) : 0;
  });
}

/** Turns a ranking into a decision about how to reply. */
export function decide(
  ranked: RankedArticle[],
  { canAnswer = true } = {},
): HelpMatch {
  const [top, next] = ranked;
  const articleIds = ranked
    .filter(
      (entry): entry is { id: string; score: number } =>
        entry.id !== null && entry.score >= SEARCH_MIN_SCORE,
    )
    .slice(0, SEARCH_RESULT_COUNT)
    .map(({ id }) => id);

  const isClear = isClearMatch(top.score, top.score - next.score);
  if (top.id === null && isClear) return { kind: "uncovered", articleIds };
  if (articleIds.length === 0) return { kind: "uncovered", articleIds };
  if (canAnswer && isClear) return { kind: "answer", articleIds };
  return { kind: "search", articleIds };
}

/** Runs the embedding model on this server's CPU. No external AI API is used. */
export async function loadLocalEmbedder(): Promise<Embed> {
  const { env, pipeline } = await import("@huggingface/transformers");
  env.cacheDir = MODEL_CACHE_DIR;
  const extract = await pipeline("feature-extraction", EMBEDDING_MODEL, {
    dtype: "q8",
    device: "cpu",
  });
  return async (texts) => {
    const output = await extract(texts, { pooling: "mean", normalize: true });
    return output.tolist() as number[][];
  };
}

let ranker: ReturnType<typeof createRanker> | null = null;
let lastFailureAt = 0;

function localRanker() {
  if (!ranker && Date.now() - lastFailureAt < RETRY_AFTER_FAILURE_MS)
    return null;
  ranker ??= loadLocalEmbedder().then(createRanker);
  return ranker;
}

function reportFailure(error: unknown) {
  ranker = null;
  lastFailureAt = Date.now();
  console.error("[chatbot-matcher] Local matching is unavailable:", error);
}

/** Loads the model at server start, so the first merchant doesn't wait. */
export function warmHelpMatcher() {
  localRanker()?.catch(reportFailure);
}

async function rankWithLocalModel(message: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), MATCH_WAIT_MS);
  });
  const ranking = localRanker()
    ?.then((rank) => rank(message))
    .catch((error) => {
      reportFailure(error);
      return null;
    });
  const result = await Promise.race([ranking ?? null, timeout]);
  clearTimeout(timer);
  return result;
}

const REFERS_BACK = /\b(?:it|its|that|them|those|these|this one|same)\b/i;
const MAX_FOLLOW_UP_WORDS = 10;

/** True for questions such as "how do I delete it?" that need earlier context. */
export function isFollowUp(message: string) {
  return (
    REFERS_BACK.test(message) &&
    message.trim().split(/\s+/).length <= MAX_FOLLOW_UP_WORDS
  );
}

/**
 * Finds help for a question. `previousQuestion` is only used for follow-ups,
 * which always go to the AI because they depend on the conversation.
 */
export async function findHelp(
  message: string,
  previousQuestion?: string,
): Promise<HelpMatch> {
  const exact = exactMatches.get(cleanQuestion(message));
  if (exact) return { kind: "answer", articleIds: [exact] };

  const needsContext = Boolean(previousQuestion) && isFollowUp(message);
  const query = needsContext ? `${previousQuestion} ${message}` : message;
  const ranked = await rankWithLocalModel(query);
  return ranked
    ? decide(ranked, { canAnswer: !needsContext })
    : decide(rankByKeywords(query), { canAnswer: false });
}

/** Questions to offer next, in the words used in the help library. */
export function suggestedQuestions(articleIds: readonly string[]) {
  return articleIds.flatMap((id) => HELP_ARTICLES[id]?.questions[0] ?? []);
}
