import type { Blueprint } from '../content/blueprint.js';
import type { Subtest } from '../generated/prisma/enums.js';

export const MAX_POINTS = 5;

type Key = { answerKey: string | null; weights: unknown };
export function pointsFor(answer: string | null, { answerKey, weights }: Key): number {
  if (!answer) return 0;
  if (weights) return (weights as Record<string, number>)[answer] ?? 0;
  return answer === answerKey ? MAX_POINTS : 0;
}

export type SubtestScore = { subtest: Subtest; points: number; max: number; threshold: number; passed: boolean };
export type TryoutScores = { points: number; max: number; passed: boolean; subtests: SubtestScore[] };

/** Ambang batas ikut disimpan, supaya hasil lama tetap benar setelah kisi-kisi berganti. */
export function scoreTryout(rows: readonly { subtest: Subtest; points: number }[], blueprint: Blueprint): TryoutScores {
  const subtests = blueprint.subtests.flatMap(({ id, threshold }) => {
    const own = rows.filter((r) => r.subtest === id);
    if (!own.length) return [];
    const points = own.reduce((sum, r) => sum + r.points, 0);
    return [{ subtest: id, points, max: own.length * MAX_POINTS, threshold, passed: points >= threshold }];
  });
  return {
    points: subtests.reduce((sum, s) => sum + s.points, 0),
    max: subtests.reduce((sum, s) => sum + s.max, 0),
    passed: subtests.every((s) => s.passed),
    subtests,
  };
}

export type CategoryResult = { code: string; name: string; subtest: Subtest; questions: number; points: number };

/** Tiga kategori terlemah, SRS bagian 4.5. */
export const weakest = (rows: readonly CategoryResult[], minimum = 1) =>
  rows
    .filter((r) => r.questions >= minimum && r.points < r.questions * MAX_POINTS)
    .sort((a, b) => a.points / a.questions - b.points / b.questions || b.questions - a.questions)
    .slice(0, 3);
