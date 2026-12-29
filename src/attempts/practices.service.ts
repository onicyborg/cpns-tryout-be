import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AttemptsService, notFound } from './attempts.service.js';
import { pickQuestions } from './compose.js';
import { CATEGORY, toReview } from './review.js';
import { MAX_POINTS, pointsFor } from './scoring.js';

const QUESTIONS = 10;

@Injectable()
export class PracticesService {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(AttemptsService) private readonly attempts: AttemptsService,
  ) {}

  /** Memulai, atau mengembalikan latihan kategori itu yang belum selesai. */
  async start(userId: string, code: string) {
    const category = await this.db.category.findUnique({ where: { code } });
    if (!category) throw notFound();
    const running = { where: { userId, categoryId: category.id, kind: 'PRACTICE', status: 'ACTIVE' }, select: { id: true } } as const;
    const current = await this.db.attempt.findFirst(running);
    if (current) return current;
    const { id: blueprintId } = await this.attempts.blueprint();
    const questions = pickQuestions(await this.attempts.pool(userId, [code]), [code], QUESTIONS);
    return this.db.$transaction(async (tx) => {
      await this.attempts.lockUser(tx, userId);
      const active = await tx.attempt.findFirst(running);
      if (active) return active;
      const { id } = await tx.attempt.create({ data: { userId, kind: 'PRACTICE', categoryId: category.id, blueprintId, startedAt: new Date() }, select: { id: true } });
      await this.attempts.addQuestions(tx, userId, id, questions);
      return { id };
    });
  }

  async get(userId: string, id: string) {
    const attempt = await this.db.attempt.findFirst({
      where: { id, userId, kind: 'PRACTICE' },
      include: { category: { select: { code: true, name: true, subtest: true } }, questions: { orderBy: { position: 'asc' }, include: { revision: true, question: { include: { category: CATEGORY } } } } },
    });
    if (!attempt) throw notFound();
    return {
      id,
      status: attempt.status,
      category: attempt.category,
      scores: attempt.scores,
      questions: attempt.questions.map(({ position, answer, points, question, revision }) => ({
        position,
        answer,
        points,
        body: revision.body,
        options: revision.options,
        images: revision.images,
        review: answer ? toReview(question, revision) : null,
      })),
    };
  }

  async answer(userId: string, id: string, position: number, answer: string) {
    return this.db.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM attempts WHERE id = ${id}::uuid AND user_id = ${userId}::uuid AND kind = 'PRACTICE' FOR UPDATE`;
      const row = locked && (await tx.attemptQuestion.findUnique({
        where: { attemptId_position: { attemptId: id, position } },
        include: { revision: true, question: { include: { category: CATEGORY } } },
      }));
      if (!row) throw notFound();
      if (row.answer) throw new AppError(409, 'ALREADY_ANSWERED', 'Soal ini sudah kamu jawab.');
      const points = pointsFor(answer, row.revision);
      const now = new Date();
      await tx.attemptQuestion.update({ where: { id: row.id }, data: { answer, points, answeredAt: now } });
      const all = await tx.attemptQuestion.findMany({ where: { attemptId: id }, select: { answer: true, points: true } });
      if (all.every((q) => q.answer)) {
        const total = all.reduce((sum, q) => sum + (q.points ?? 0), 0);
        const scores = { points: total, max: all.length * MAX_POINTS, correct: all.filter((q) => q.points === MAX_POINTS).length, questions: all.length };
        await tx.attempt.update({ where: { id }, data: { status: 'FINISHED', finishedAt: now, finishReason: 'SUBMITTED', scores } });
      }
      return { answer, points, review: toReview(row.question, row.revision) };
    });
  }
}
