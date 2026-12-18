/** Edit distance where swapping two neighbouring letters counts as one edit. */
export function editDistance(a: string, b: string) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) =>
      i === 0 ? j : j === 0 ? i : 0,
    ),
  );
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      rows[i][j] = Math.min(
        rows[i - 1][j] + 1,
        rows[i][j - 1] + 1,
        rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
      }
    }
  }
  return rows[a.length][b.length];
}

const MAX_MISSING_LETTERS = 2;

/** True when `known` is `word` with a letter or two left out, like "campin". */
export function hasMissingLetters(word: string, known: string) {
  const missing = known.length - word.length;
  if (missing < 1 || missing > MAX_MISSING_LETTERS || word[0] !== known[0]) {
    return false;
  }
  let matched = 0;
  for (const letter of known) if (letter === word[matched]) matched += 1;
  return matched === word.length;
}
