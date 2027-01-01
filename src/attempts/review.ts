import type { CategoryContent } from '../content/material.js';
import type { Prisma } from '../generated/prisma/client.js';

export const CATEGORY = { select: { code: true, name: true, subtest: true, content: true } } as const;

/** Kolom yang boleh dilihat selama soal belum selesai dikerjakan. Kunci, bobot, dan pembahasan tidak ikut. */
export const OPEN_REVISION = { select: { body: true, options: true, images: true } } as const;

type Question = { code: string; topic: string | null; currentRevisionId: string | null; category: Prisma.CategoryGetPayload<typeof CATEGORY> };

/** Isi pembahasan. Hanya untuk tryout yang selesai, soal latihan yang sudah dijawab, dan admin. */
export function toReview(question: Question, revision: Prisma.QuestionRevisionGetPayload<object>) {
  const { body, options, images, answerKey, weights, explanation, quickTip, trap, steps, source, license } = revision;
  const { code, name, subtest, content } = question.category;
  return {
    code: question.code,
    category: { code, name, subtest },
    /** Materi yang dipakai soal ini saja, bukan seluruh kategori. */
    topic: (content as CategoryContent | null)?.topics?.find((t) => t.id === question.topic) ?? null,
    /** Soal ini sudah diperbaiki setelah dikerjakan. */
    revised: question.currentRevisionId !== revision.id,
    body, options, images, answerKey, weights, explanation, quickTip, trap, steps, source, license,
  };
}
