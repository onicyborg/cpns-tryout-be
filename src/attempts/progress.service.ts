import { Inject, Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import type { TryoutMode } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { weakest, type CategoryResult } from './scoring.js';
import { TryoutsService } from './tryouts.service.js';

const PAGE = 20;
const TRYOUT = { id: true, mode: true, finishedAt: true, scores: true } as const;

@Injectable()
export class ProgressService {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(TryoutsService) private readonly tryouts: TryoutsService,
  ) {}

  async home(userId: string) {
    const options = await this.tryouts.options(userId);
    const [recent, categories] = await Promise.all([
      this.db.attempt.findMany({ where: { userId, kind: 'TRYOUT', status: 'FINISHED' }, orderBy: { finishedAt: 'desc' }, take: 3, select: TRYOUT }),
      // points baru terisi setelah soal dinilai, jadi tryout yang berjalan tidak ikut dihitung.
      this.db.$queryRaw<CategoryResult[]>`
        SELECT c.code, c.name, c.subtest::text AS subtest, count(*)::int AS questions, sum(aq.points)::int AS points
        FROM attempt_questions aq
        JOIN attempts a ON a.id = aq.attempt_id
        JOIN questions q ON q.id = aq.question_id
        JOIN categories c ON c.id = q.category_id
        WHERE a.user_id = ${userId}::uuid AND aq.points IS NOT NULL
        GROUP BY c.id`,
    ]);
    return { ...options, recent, weakest: weakest(categories, 5) };
  }

  async history(userId: string, { kind, mode, page }: { kind: 'TRYOUT' | 'PRACTICE'; mode?: TryoutMode; page: number }) {
    const where: Prisma.AttemptWhereInput = kind === 'TRYOUT' ? { userId, kind, status: 'FINISHED', mode } : { userId, kind };
    const window = { skip: (page - 1) * PAGE, take: PAGE };
    if (kind === 'TRYOUT') {
      const [total, items] = await Promise.all([this.db.attempt.count({ where }), this.db.attempt.findMany({ where, orderBy: { finishedAt: 'desc' }, ...window, select: TRYOUT })]);
      return { total, items };
    }
    const [total, rows] = await Promise.all([
      this.db.attempt.count({ where }),
      this.db.attempt.findMany({
        where,
        orderBy: { startedAt: 'desc' },
        ...window,
        select: { id: true, status: true, startedAt: true, scores: true, category: { select: { name: true, subtest: true } }, questions: { select: { answer: true } } },
      }),
    ]);
    return { total, items: rows.map(({ questions, ...row }) => ({ ...row, questions: questions.length, answered: questions.filter((q) => q.answer).length })) };
  }
}
