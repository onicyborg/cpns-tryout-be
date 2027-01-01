import { copyFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { v7 as uuidv7 } from 'uuid';
import { Prisma, type PrismaClient } from '../generated/prisma/client.js';
import type { Bank } from './bank.js';
import type { Blueprint } from './blueprint.js';

const BATCH = 500;
const json = (value: unknown) => (value === null ? Prisma.DbNull : (value as Prisma.InputJsonValue));

function* batches<T>(items: T[]) {
  for (let i = 0; i < items.length; i += BATCH) yield items.slice(i, i + BATCH);
}

/** Gambar dinamai menurut hash isinya, jadi aman disalin sebelum transaksi dan aman diulang. */
function copyImages(images: Bank['images'], dir: string) {
  mkdirSync(dir, { recursive: true });
  for (const [hash, { path }] of images) {
    const target = join(dir, hash);
    if (existsSync(target)) continue;
    copyFileSync(path, `${target}.tmp`);
    renameSync(`${target}.tmp`, target);
  }
}

export async function importBank(db: PrismaClient, blueprint: Blueprint, bank: Bank, imageDir: string) {
  copyImages(bank.images, imageDir);
  return db.$transaction(
    async (tx) => {
      // Dua impor bersamaan akan saling menunggu.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('jitu:import'))`;
      const run = await tx.importRun.create({ data: {} });

      await tx.blueprint.updateMany({ where: { code: { not: blueprint.id } }, data: { active: false } });
      await tx.blueprint.upsert({
        where: { code: blueprint.id },
        create: { code: blueprint.id, config: blueprint, active: true },
        update: { config: blueprint, active: true },
      });

      const categoryIds = new Map<string, string>();
      const subcategoryIds = new Map<string, string>();
      for (const { subcategories, code, content, ...rest } of bank.categories) {
        const data = { ...rest, content: json(content) };
        const { id } = await tx.category.upsert({ where: { code }, create: { code, ...data }, update: data });
        categoryIds.set(code, id);
        for (const s of subcategories) {
          const where = { categoryId_code: { categoryId: id, code: s.code } };
          const saved = await tx.subcategory.upsert({ where, create: { categoryId: id, ...s }, update: { name: s.name } });
          subcategoryIds.set(`${code}/${s.code}`, saved.id);
        }
      }

      const existing = new Map(
        (
          await tx.question.findMany({
            select: { id: true, code: true, categoryId: true, subcategoryId: true, topic: true, eligible: true, openLicense: true, currentRevision: { select: { hash: true } } },
          })
        ).map((q) => [q.code, q]),
      );
      const place = (q: Bank['questions'][number]) => ({
        categoryId: categoryIds.get(q.category)!,
        subcategoryId: q.subcategory ? subcategoryIds.get(`${q.category}/${q.subcategory}`)! : null,
        topic: q.topic,
        openLicense: q.openLicense,
        eligible: true,
      });

      const added = bank.questions.filter((q) => !existing.has(q.code));
      for (const part of batches(added)) await tx.question.createMany({ data: part.map((q) => ({ code: q.code, ...place(q) })) });

      let moved = 0;
      for (const q of bank.questions) {
        const old = existing.get(q.code);
        const next = place(q);
        if (!old || (Object.keys(next) as (keyof typeof next)[]).every((k) => old[k] === next[k])) continue;
        await tx.question.update({ where: { code: q.code }, data: next });
        moved++;
      }

      // disabled_at milik admin tidak disentuh, jadi soal yang dimatikan tetap mati.
      const codes = new Set(bank.questions.map((q) => q.code));
      const gone = [...existing.values()].filter((q) => q.eligible && !codes.has(q.code)).map((q) => q.id);
      for (const ids of batches(gone)) await tx.question.updateMany({ where: { id: { in: ids } }, data: { eligible: false } });

      const ids = new Map((await tx.question.findMany({ select: { id: true, code: true } })).map((q) => [q.code, q.id]));
      const changed = bank.questions.filter((q) => existing.get(q.code)?.currentRevision?.hash !== q.hash);
      for (const part of batches(changed)) {
        const rows = part.map((q) => ({ id: uuidv7(), questionId: ids.get(q.code)!, q }));
        await tx.questionRevision.createMany({
          data: rows.map(({ id, questionId, q }) => ({ id, questionId, hash: q.hash, ...q.revision, weights: json(q.revision.weights), source: q.revision.source as Prisma.InputJsonObject })),
        });
        await tx.$executeRaw`UPDATE questions SET current_revision_id = r.id FROM question_revisions r
          WHERE r.question_id = questions.id AND r.id = ANY(${rows.map((r) => r.id)}::uuid[])`;
      }

      const summary = { questions: bank.questions.length, added: added.length, revised: changed.length - added.length, moved, removed: gone.length, images: bank.images.size };
      await tx.importRun.update({ where: { id: run.id }, data: { finishedAt: new Date(), summary } });
      return summary;
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
}
