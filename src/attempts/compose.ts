import { randomInt } from 'node:crypto';
import { AppError } from '../common/app-error.js';

export type Candidate = { id: string; revisionId: string; category: string; lastSeenAt: Date | null };

export function shuffle<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Aturan pemilihan soal, SRS bagian 4.1. */
export function pickQuestions(pool: readonly Candidate[], categories: readonly string[], count: number): Candidate[] {
  const fresh = new Map(categories.map((c) => [c, shuffle(pool.filter((q) => q.category === c && !q.lastSeenAt))]));
  const base = Math.floor(count / categories.length);
  const picked = shuffle(categories).flatMap((c, i) => fresh.get(c)!.splice(0, base + (i < count % categories.length ? 1 : 0)));

  while (picked.length < count) {
    const richest = [...fresh.values()].reduce((a, b) => (b.length > a.length ? b : a));
    const next = richest.pop();
    if (!next) break;
    picked.push(next);
  }
  if (picked.length < count) {
    const seen = shuffle(pool.filter((q) => q.lastSeenAt)).sort((a, b) => a.lastSeenAt!.getTime() - b.lastSeenAt!.getTime());
    picked.push(...seen.slice(0, count - picked.length));
  }
  if (picked.length < count) throw new AppError(409, 'NOT_ENOUGH_QUESTIONS', 'Soal yang tersedia belum cukup untuk pilihan ini.');
  return shuffle(picked);
}
