import { readFileSync } from 'node:fs';
import { z } from 'zod';

export const SUBTESTS = ['TWK', 'TIU', 'TKP'] as const;

const schema = z.strictObject({
  id: z.string().regex(/^\d{4}$/),
  source: z.string().min(1),
  examStartsOn: z.iso.date(),
  fullMinutes: z.int().positive(),
  subtests: z
    .array(
      z.strictObject({
        id: z.enum(SUBTESTS),
        questions: z.int().positive(),
        scoring: z.discriminatedUnion('type', [
          z.strictObject({ type: z.literal('KEY'), correct: z.int().positive() }),
          z.strictObject({ type: z.literal('WEIGHT') }),
        ]),
        threshold: z.int().nonnegative(),
        practiceMinutes: z.int().positive(),
        categories: z.array(z.string().min(1)).min(1),
      }),
    )
    // Urutan subtes tetap: TWK, TIU, TKP (PRD 5.2).
    .refine((s) => s.map((x) => x.id).join() === SUBTESTS.join(), 'harus berisi TWK, TIU, TKP berurutan')
    .refine((s) => {
      const all = s.flatMap((x) => x.categories);
      return new Set(all).size === all.length;
    }, 'kategori tidak boleh ganda'),
});

export type Blueprint = z.infer<typeof schema>;
export const parseBlueprint = (value: unknown): Blueprint => schema.parse(value);
export const readBlueprint = (path: string) => parseBlueprint(JSON.parse(readFileSync(path, 'utf8')));
