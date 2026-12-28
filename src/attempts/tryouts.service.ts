import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppError } from '../common/app-error.js';
import { parseBlueprint } from '../content/blueprint.js';
import type { Attempt, Prisma } from '../generated/prisma/client.js';
import type { TryoutMode } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AttemptsService, notFound } from './attempts.service.js';
import { pickQuestions } from './compose.js';
import { CATEGORY, OPEN_REVISION, toReview } from './review.js';
import { pointsFor, scoreTryout, weakest, type CategoryResult, type TryoutScores } from './scoring.js';

const START = { timeout: 15_000, maxWait: 10_000 };
const ended = () => new AppError(409, 'ATTEMPT_ENDED', 'Tryout ini sudah berakhir.');

@Injectable()
export class TryoutsService {
  private readonly logger = new Logger(TryoutsService.name);

  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(AttemptsService) private readonly attempts: AttemptsService,
  ) {}

  async options(userId: string) {
    const { config } = await this.attempts.blueprint();
    return {
      examStartsOn: config.examStartsOn,
      minutes: config.fullMinutes,
      subtests: config.subtests.map(({ id, questions, practiceMinutes, threshold }) => ({ id, questions, minutes: practiceMinutes, threshold })),
      active: await this.active(userId),
    };
  }

  async active(userId: string) {
    const attempt = await this.db.attempt.findFirst({ where: { userId, kind: 'TRYOUT', status: 'ACTIVE' } });
    if (!attempt) return null;
    if (attempt.endsAt! <= new Date()) {
      await this.close(attempt.id);
      return null;
    }
    const [questions, answered] = await Promise.all([
      this.db.attemptQuestion.count({ where: { attemptId: attempt.id } }),
      this.db.attemptQuestion.count({ where: { attemptId: attempt.id, answer: { not: null } } }),
    ]);
    return { id: attempt.id, mode: attempt.mode, endsAt: attempt.endsAt, serverTime: new Date(), questions, answered };
  }

  async start(userId: string, mode: TryoutMode) {
    // Menutup tryout yang waktunya habis tetapi belum diproses penjadwal.
    await this.active(userId);
    const { id: blueprintId, config } = await this.attempts.blueprint();
    const subtests = config.subtests.filter((s) => mode === 'FULL' || s.id === mode);
    const minutes = mode === 'FULL' ? config.fullMinutes : subtests[0]!.practiceMinutes;
    return this.db.$transaction(async (tx) => {
      await this.attempts.lockUser(tx, userId);
      if (await tx.attempt.findFirst({ where: { userId, kind: 'TRYOUT', status: 'ACTIVE' }, select: { id: true } }))
        throw new AppError(409, 'TRYOUT_ALREADY_ACTIVE', 'Masih ada tryout yang berjalan. Lanjutkan yang itu dulu.');
      const pool = await this.attempts.pool(tx, userId, subtests.flatMap((s) => s.categories));
      const questions = subtests.flatMap((s) => pickQuestions(pool.filter((q) => s.categories.includes(q.category)), s.categories, s.questions));
      const startedAt = new Date();
      const { id } = await tx.attempt.create({
        data: { userId, kind: 'TRYOUT', mode, blueprintId, startedAt, endsAt: new Date(startedAt.getTime() + minutes * 60_000) },
        select: { id: true },
      });
      await this.attempts.addQuestions(tx, userId, id, questions);
      return { id };
    }, START);
  }

  async exam(userId: string, id: string) {
    const attempt = await this.find(userId, id);
    if (attempt.status === 'FINISHED') throw ended();
    const questions = await this.db.attemptQuestion.findMany({
      where: { attemptId: id },
      orderBy: { position: 'asc' },
      select: { position: true, answer: true, revision: OPEN_REVISION, question: { select: { category: { select: { name: true, subtest: true } } } } },
    });
    return {
      id,
      mode: attempt.mode,
      startedAt: attempt.startedAt,
      endsAt: attempt.endsAt,
      serverTime: new Date(),
      questions: questions.map(({ position, answer, revision, question: { category } }) => ({ position, answer, subtest: category.subtest, category: category.name, ...revision })),
    };
  }

  async answer(userId: string, id: string, position: number, answer: string) {
    const now = new Date();
    // FOR SHARE membuat penilaian menunggu, jadi jawaban tidak bisa masuk setelah dinilai.
    const saved = await this.db.$executeRaw`
      WITH a AS (
        SELECT id FROM attempts
        WHERE id = ${id}::uuid AND user_id = ${userId}::uuid AND kind = 'TRYOUT' AND status = 'ACTIVE' AND ends_at > ${now}
        FOR SHARE
      )
      UPDATE attempt_questions q SET answer = ${answer}, answered_at = ${now} FROM a WHERE q.attempt_id = a.id AND q.position = ${position}`;
    if (!saved) {
      if ((await this.find(userId, id)).status === 'FINISHED') throw ended();
      throw notFound();
    }
    return { serverTime: now };
  }

  async finish(userId: string, id: string) {
    const attempt = await this.find(userId, id);
    if (attempt.status === 'ACTIVE') await this.close(id, true);
  }

  async result(userId: string, id: string) {
    const attempt = await this.finished(userId, id);
    const rows = await this.db.attemptQuestion.findMany({
      where: { attemptId: id },
      orderBy: { position: 'asc' },
      select: { position: true, answer: true, points: true, question: { select: { category: { select: { code: true, name: true, subtest: true } } } } },
    });
    const categories = new Map<string, CategoryResult>();
    for (const { points, question: { category } } of rows) {
      const c = categories.get(category.code) ?? { ...category, questions: 0, points: 0 };
      c.questions++;
      c.points += points ?? 0;
      categories.set(category.code, c);
    }
    return {
      id,
      mode: attempt.mode,
      startedAt: attempt.startedAt,
      finishedAt: attempt.finishedAt,
      finishReason: attempt.finishReason,
      scores: attempt.scores as TryoutScores,
      weakest: weakest([...categories.values()]),
      questions: rows.map(({ position, answer, points, question }) => ({ position, answer, points: points ?? 0, subtest: question.category.subtest })),
    };
  }

  async review(userId: string, id: string, position: number) {
    await this.finished(userId, id);
    const row = await this.db.attemptQuestion.findUnique({
      where: { attemptId_position: { attemptId: id, position } },
      include: { revision: true, question: { include: { category: CATEGORY } } },
    });
    if (!row) throw notFound();
    return { position, answer: row.answer, points: row.points ?? 0, ...toReview(row.question, row.revision) };
  }

  /** Dipanggil penjadwal setiap menit. */
  async closeExpired() {
    const expired = await this.db.attempt.findMany({ where: { kind: 'TRYOUT', status: 'ACTIVE', endsAt: { lte: new Date() } }, select: { id: true } });
    for (const { id } of expired) await this.close(id).catch((e: unknown) => this.logger.error(`Tryout ${id} gagal ditutup: ${e instanceof Error ? e.message : 'tidak diketahui'}`));
  }

  /** Mengakhiri dan menilai. Baris tryout dikunci, jadi penilaian hanya terjadi sekali. */
  private async close(id: string, byUser = false) {
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM attempts WHERE id = ${id}::uuid FOR UPDATE`;
      const attempt = await tx.attempt.findUniqueOrThrow({ where: { id }, include: { blueprint: true } });
      if (attempt.status === 'FINISHED') return;
      const now = new Date();
      const timeUp = attempt.endsAt! <= now;
      if (!timeUp && !byUser) return;
      const rows = await tx.attemptQuestion.findMany({
        where: { attemptId: id },
        select: { id: true, answer: true, revision: { select: { answerKey: true, weights: true } }, question: { select: { category: { select: { subtest: true } } } } },
      });
      if (!timeUp && rows.some((r) => !r.answer)) throw new AppError(409, 'UNANSWERED_REMAIN', 'Masih ada soal yang belum dijawab.');
      const scored = rows.map((r) => ({ id: r.id, subtest: r.question.category.subtest, points: pointsFor(r.answer, r.revision) }));
      await tx.$executeRaw`
        UPDATE attempt_questions q SET points = s.points
        FROM unnest(${scored.map((s) => s.id)}::uuid[], ${scored.map((s) => s.points)}::int[]) AS s(id, points) WHERE q.id = s.id`;
      await tx.attempt.update({
        where: { id },
        data: {
          status: 'FINISHED',
          finishReason: timeUp ? 'TIME_UP' : 'SUBMITTED',
          finishedAt: timeUp ? attempt.endsAt : now,
          scores: scoreTryout(scored, parseBlueprint(attempt.blueprint.config)) satisfies Prisma.InputJsonObject,
        },
      });
    });
  }

  private async find(userId: string, id: string): Promise<Attempt> {
    const where = { id, userId, kind: 'TRYOUT' } as const;
    const attempt = await this.db.attempt.findFirst({ where });
    if (!attempt) throw notFound();
    if (attempt.status === 'FINISHED' || attempt.endsAt! > new Date()) return attempt;
    await this.close(id);
    return this.db.attempt.findFirstOrThrow({ where });
  }

  private async finished(userId: string, id: string) {
    const attempt = await this.find(userId, id);
    if (attempt.status !== 'FINISHED') throw new AppError(409, 'ATTEMPT_ACTIVE', 'Tryout ini belum selesai.');
    return attempt;
  }
}
