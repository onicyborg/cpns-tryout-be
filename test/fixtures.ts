import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { v7 as uuidv7 } from 'uuid';
import { readBlueprint } from '../src/content/blueprint.js';
import type { Role } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

export const blueprint = readBlueprint('blueprints/2026.json');
const options = { A: 'satu', B: 'dua', C: 'tiga', D: 'empat', E: 'lima' };
export const WEIGHTS = { A: 1, B: 2, C: 3, D: 4, E: 5 };
export const SECRET = 'PEMBAHASAN-RAHASIA';

/** Kunci TWK dan TIU selalu B, opsi terbaik TKP selalu E. */
export async function seedQuestions(db: PrismaService, perCategory: number) {
  await db.$executeRaw`TRUNCATE users, blueprints, categories, import_runs, app_settings CASCADE`;
  await db.blueprint.create({ data: { code: blueprint.id, config: blueprint, active: true } });
  for (const s of blueprint.subtests) {
    for (const [order, code] of s.categories.entries()) {
      const category = await db.category.create({ data: { code, name: code, subtest: s.id, order } });
      const rows = Array.from({ length: perCategory }, (_, i) => ({ id: uuidv7(), revision: uuidv7(), code: `${code}-${i}` }));
      await db.question.createMany({ data: rows.map((r, i) => ({ id: r.id, code: r.code, categoryId: category.id, eligible: true, openLicense: i % 2 === 0 })) });
      await db.questionRevision.createMany({
        data: rows.map((r) => ({
          id: r.revision, questionId: r.id, hash: r.code, body: `Soal ${r.code}`, options, images: { body: [], options: {} },
          answerKey: s.id === 'TKP' ? null : 'B', weights: s.id === 'TKP' ? WEIGHTS : undefined, explanation: SECRET, quickTip: SECRET, trap: SECRET, source: { name: 'uji' },
        })),
      });
    }
  }
  await db.$executeRaw`UPDATE questions SET current_revision_id = r.id FROM question_revisions r WHERE r.question_id = questions.id`;
}

export async function signIn(app: INestApplication, name: string, role: Role = 'USER') {
  const db = app.get(PrismaService);
  const user = await db.user.create({ data: { name, email: `${name}@example.com`, passwordHash: 'x', emailVerifiedAt: new Date(), role } });
  const session = await db.session.create({ data: { userId: user.id, refreshHash: uuidv7(), expiresAt: new Date(Date.now() + 6e7) } });
  const cookie = `jitu_access=${await app.get(JwtService, { strict: false }).signAsync({ sub: user.id, role, sid: session.id })}`;
  const send = (method: 'get' | 'post' | 'put' | 'patch', path: string, body?: object) =>
    request(app.getHttpServer())[method](`/api/v1${path}`).set('Origin', process.env.APP_ORIGIN!).set('Cookie', cookie).send(body);
  return { id: user.id, send };
}
