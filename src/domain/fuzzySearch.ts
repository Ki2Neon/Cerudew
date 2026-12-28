/** The runtime supplies the same Rust matcher used by the help index. */
type ScoreFields = (query: string, fields: string[]) => Uint32Array;
let scoreFields: ScoreFields | undefined;

export function bindFuzzyScores(score: ScoreFields): void {
  scoreFields = score;
}

/** Score independent fields in a single WASM call. A match must fit entirely
 * inside one field, even when an entry has multiple names and aliases. */
export function scoreCandidates<T>(query: string, candidates: readonly T[], fields: (value: T) => string[]) {
  if (!query) return candidates.map(value => ({ value, rank: 1 }));
  if (!scoreFields) throw new Error("Search is not initialized");
  const rows = candidates.map(fields);
  const scores = scoreFields(query, rows.flat());
  let offset = 0;
  return candidates.map((value, index) => {
    let rank = 0;
    for (let i = 0; i < rows[index].length; i++) rank = Math.max(rank, scores[offset++]);
    return { value, rank };
  });
}
