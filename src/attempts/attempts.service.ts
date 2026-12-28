import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../common/app-error.js';
import { parseBlueprint } from '../content/blueprint.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type { Candidate } from './compose.js';

export const notFound = () => new AppError(404, 'NOT_FOUND', 'Yang kamu cari tidak ditemukan.');

/** Bagian yang sama antara tryout dan latihan. */
@Injectable()
export class AttemptsService {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(SettingsService) private readonly settings: SettingsService,
  ) {}

  async blueprint() {
    const row = await this.db.blueprint.findFirst({ where: { active: true } });
    if (!row) throw new AppError(503, 'NOT_READY', 'Soal belum diimpor. Hubungi admin.');
    return { id: row.id, config: parseBlueprint(row.config) };
  }

  /** Dua permintaan Mulai dari orang yang sama diproses bergantian. */
  lockUser(tx: Prisma.TransactionClient, userId: string) {
    return tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
  }

  /** Dipanggil sebelum transaksi: membutuhkan sambungan kedua di dalam transaksi bisa membuat semua orang saling menunggu. */
  async pool(userId: string, categories: string[]): Promise<Candidate[]> {
    const { openLicenseOnly } = await this.settings.get();
    return this.db.$queryRaw<Candidate[]>`
      SELECT q.id, q.current_revision_id AS "revisionId", c.code AS category, e.last_seen_at AS "lastSeenAt"
      FROM questions q
      JOIN categories c ON c.id = q.category_id
      LEFT JOIN question_exposures e ON e.question_id = q.id AND e.user_id = ${userId}::uuid
      WHERE c.code = ANY(${categories}) AND q.eligible AND q.disabled_at IS NULL AND q.current_revision_id IS NOT NULL
        AND (q.open_license OR NOT ${openLicenseOnly})`;
  }

  async addQuestions(tx: Prisma.TransactionClient, userId: string, attemptId: string, questions: Candidate[]) {
    await tx.attemptQuestion.createMany({ data: questions.map((q, i) => ({ attemptId, position: i + 1, questionId: q.id, revisionId: q.revisionId })) });
    await tx.$executeRaw`
      INSERT INTO question_exposures (user_id, question_id, last_seen_at)
      SELECT ${userId}::uuid, unnest(${questions.map((q) => q.id)}::uuid[]), ${new Date()}
      ON CONFLICT (user_id, question_id) DO UPDATE SET last_seen_at = excluded.last_seen_at, times = question_exposures.times + 1`;
  }
}
