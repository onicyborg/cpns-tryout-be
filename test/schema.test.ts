import { afterAll, beforeEach, expect, test } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const db = new PrismaService(loadEnv());
beforeEach(() => db.$executeRaw`TRUNCATE users, blueprints, categories, invite_codes CASCADE`);
afterAll(() => db.$disconnect());

const V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const user = () => db.user.create({ data: { name: 'Rani', email: 'rani@example.com', passwordHash: 'x' } });
const blueprint = () => db.blueprint.create({ data: { code: '2026', config: {}, active: true } });

test('setiap tabel punya id UUID v7 yang dibuat database', async () => {
  const rows = await db.$queryRaw<{ table_name: string; data_type: string | null; column_default: string | null }[]>`
    SELECT t.table_name::text, c.data_type::text, c.column_default::text FROM information_schema.tables t
    LEFT JOIN information_schema.columns c ON c.table_schema = t.table_schema AND c.table_name = t.table_name AND c.column_name = 'id'
    WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE' AND t.table_name <> '_prisma_migrations'`;
  expect(rows).toHaveLength(15);
  for (const r of rows) expect(r).toMatchObject({ data_type: 'uuid', column_default: 'uuidv7()' });
  expect((await user()).id).toMatch(V7);
});

test('jam tersimpan sebagai UTC apa pun zona server database', async () => {
  const { createdAt } = await user();
  const [row] = await db.$queryRaw<{ gap: number }[]>`SELECT abs(extract(epoch FROM now() - created_at))::float8 AS gap FROM users`;
  expect(row!.gap).toBeLessThan(60);
  expect(Math.abs(Date.now() - createdAt.getTime())).toBeLessThan(60_000);
});

test('dua Mulai bersamaan hanya menghasilkan satu tryout aktif', async () => {
  const [u, b] = [await user(), await blueprint()];
  const start = () =>
    db.attempt.create({ data: { userId: u.id, blueprintId: b.id, kind: 'TRYOUT', mode: 'FULL', endsAt: new Date(Date.now() + 6e6) } });
  const results = await Promise.allSettled([start(), start()]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);

  await db.attempt.updateMany({ data: { status: 'FINISHED' } });
  await expect(start()).resolves.toBeDefined();
});

test('latihan aktif dibatasi per kategori, bukan per pemakai', async () => {
  const [u, b] = [await user(), await blueprint()];
  const cat = (code: string) => db.category.create({ data: { code, name: code, subtest: 'TIU', order: 1 } });
  const [a, c] = [await cat('a'), await cat('c')];
  const start = (categoryId: string) => db.attempt.create({ data: { userId: u.id, blueprintId: b.id, kind: 'PRACTICE', categoryId } });
  await start(a.id);
  await expect(start(c.id)).resolves.toBeDefined();
  await expect(start(a.id)).rejects.toThrow();
});

test('tryout tanpa batas waktu ditolak', async () => {
  const [u, b] = [await user(), await blueprint()];
  await expect(db.attempt.create({ data: { userId: u.id, blueprintId: b.id, kind: 'TRYOUT', mode: 'FULL' } })).rejects.toThrow();
});

test('email berhuruf besar dan kuota kode berlebih ditolak', async () => {
  await expect(db.user.create({ data: { name: 'R', email: 'Rani@example.com', passwordHash: 'x' } })).rejects.toThrow();
  await expect(db.inviteCode.create({ data: { code: 'X', maxUses: 1, usedCount: 2 } })).rejects.toThrow();
  await db.inviteCode.create({ data: { code: 'A', maxUses: 1 } });
  await expect(db.inviteCode.create({ data: { code: 'B', maxUses: 1 } })).rejects.toThrow();
});
