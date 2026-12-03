// Shared pgvector helpers. Vector columns are read via raw SQL as `embedding::text`,
// which yields a literal like "[0.1,0.2,...]".

/** Parse a pgvector ::text literal into an array of numbers. */
export function parseVector(literal: string): number[] {
  return literal
    .replace(/^\[/, '')
    .replace(/\]$/, '')
    .split(',')
    .map((s) => Number(s));
}

/** Unit-length copy of a vector (returns the input unchanged when its norm is 0). */
export function normalize(v: number[]): number[] {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  if (n === 0) return v;
  const inv = 1 / Math.sqrt(n);
  return v.map((x) => x * inv);
}

/** Cosine similarity of two equal-length vectors (0 when either has zero norm). */
export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
