import type { Linter } from "harper.js";
import {
  capitalizeSentences,
  expandShorthand,
  fixSentences,
  guessWord,
  mayBeName,
} from "./reply-fixes";

/** Words Harper would otherwise report as spelling mistakes. */
const PRODUCT_WORDS = [
  "SmartDonate", "Shopify", "PDP", "COD", "GWL",
  // British spellings are fine too.
  "colour", "cancelled", "centre", "cheque", "favourite", "organisation",
  "apologise", "customise", "customised", "personalise", "recognise",
];

let linter: Promise<Linter> | null = null;

/**
 * Harper runs in a worker in this browser tab, so text never leaves the page.
 * It downloads once (about 8 MB compressed), the first time it is needed.
 */
function loadLinter() {
  linter ??= (async () => {
    const [{ WorkerLinter, Dialect }, { slimBinary }] = await Promise.all([
      import("harper.js"),
      import("harper.js/slimBinary"),
    ]);
    const instance = new WorkerLinter({
      binary: slimBinary,
      dialect: Dialect.American,
    });
    await instance.setup();
    await instance.importWords(PRODUCT_WORDS);
    return instance;
  })().catch((error) => {
    linter = null;
    throw error;
  });
  return linter;
}

/** Harper reports these too, but its fix is often wrong or only cosmetic. */
const IGNORED_KINDS = new Set(["Spelling", "Typo", "Repetition", "Formatting", "Enhancement", "Style", "WordChoice", "Readability"]);

async function fixSpelling(harper: Linter, text: string) {
  const lints = await harper.lint(text, { language: "plaintext" });
  let fixed = text;
  // From the end, so earlier positions stay correct.
  for (const lint of lints.reverse()) {
    if (!["Spelling", "Typo"].includes(lint.lint_kind())) continue;
    const word = lint.get_problem_text();
    if (!/^[A-Za-z']+$/.test(word)) continue;
    const guess = guessWord(
      word,
      lint.suggestions().map((item) => item.get_replacement_text()),
    );
    if (!guess) continue;
    const { start, end } = lint.span();
    const characters = [...fixed];
    if (mayBeName(fixed, characters.slice(0, start).join("").length)) continue;
    characters.splice(start, end - start, guess);
    fixed = characters.join("");
  }
  return fixed;
}

async function applyHarperFixes(harper: Linter, text: string) {
  let current = text;
  for (let i = 0; i < 25; i += 1) {
    const lints = await harper.lint(current, { language: "plaintext" });
    const lint = lints.find(
      (item) =>
        !IGNORED_KINDS.has(item.lint_kind()) && item.suggestions().length > 0,
    );
    if (!lint) break;
    const next = await harper.applySuggestion(
      current,
      lint,
      lint.suggestions()[0],
    );
    if (next === current) break;
    current = next;
  }
  return current;
}

export async function correctWith(harper: Linter, text: string) {
  const spelled = await fixSpelling(
    harper,
    capitalizeSentences(expandShorthand(text)),
  );
  return fixSentences(await applyHarperFixes(harper, fixSentences(spelled)));
}

/** Corrects a whole reply in this browser tab. Free, private and unlimited. */
export async function correctReply(text: string) {
  return correctWith(await loadLinter(), text);
}
