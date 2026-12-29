import { mkdirSync, writeFileSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createApp } from './create-app.js';
import { seedQuestions, signIn } from './fixtures.js';

let app: INestApplication;
let db: PrismaService;
beforeAll(async () => {
  app = await createApp();
  db = app.get(PrismaService);
  await seedQuestions(db, 10);
});
afterAll(() => app.close());
beforeEach(() => db.$executeRaw`TRUNCATE users, app_settings, invite_codes CASCADE`);

test('hanya admin yang bisa membuka alamat admin', async () => {
  const rani = await signIn(app, 'rani');
  for (const path of ['users', 'invite-code', 'questions', 'settings']) await rani.send('get', `/admin/${path}`).expect(403);
  await rani.send('put', '/admin/invite-code', { code: 'KODE-BARU', maxUses: 5 }).expect(403);
});

test('akun yang dimatikan langsung kehilangan akses, dan admin tidak bisa mematikan dirinya', async () => {
  const [admin, rani] = [await signIn(app, 'admin', 'ADMIN'), await signIn(app, 'rani')];
  const list = (await admin.send('get', '/admin/users?q=RANI').expect(200)).body;
  expect(list).toMatchObject({ total: 1, items: [{ name: 'rani', disabledAt: null }] });
  expect(JSON.stringify(list)).not.toContain('passwordHash');
  await admin.send('patch', `/admin/users/${rani.id}`, { disabled: true }).expect(200);
  await rani.send('get', '/me').expect(401);
  await admin.send('patch', `/admin/users/${admin.id}`, { disabled: true }).expect(409);
});

test('kode undangan: satu yang aktif, dan batas tidak boleh di bawah yang terpakai', async () => {
  const admin = await signIn(app, 'admin', 'ADMIN');
  await db.inviteCode.create({ data: { code: 'LAMA', maxUses: 9, usedCount: 4 } });
  const res = await admin.send('put', '/admin/invite-code', { code: 'lama', maxUses: 3 }).expect(400);
  expect(res.body.error.fields.maxUses).toContain('minimal 4');
  await admin.send('put', '/admin/invite-code', { code: 'baru-1', maxUses: 3 }).expect(200);
  expect((await admin.send('get', '/admin/invite-code').expect(200)).body).toEqual({ invite: { code: 'BARU-1', maxUses: 3, usedCount: 0 } });
  expect(await db.inviteCode.count({ where: { active: true } })).toBe(1);
});

test('soal yang dimatikan dan soal tanpa lisensi terbuka tidak keluar lagi', async () => {
  const admin = await signIn(app, 'admin', 'ADMIN');
  const [first] = (await admin.send('get', '/admin/questions?category=tiu-deret&q=SOAL').expect(200)).body.items;
  await admin.send('patch', `/admin/questions/${first.id}`, { disabled: true }).expect(400);
  await admin.send('patch', `/admin/questions/${first.id}`, { disabled: true, reason: 'Kunci diragukan' }).expect(200);
  expect((await admin.send('get', `/admin/questions/${first.id}`).expect(200)).body).toMatchObject({ disabledReason: 'Kunci diragukan', answerKey: 'B' });
  expect((await admin.send('get', '/admin/questions?disabled=true').expect(200)).body.total).toBe(1);

  await admin.send('post', '/practices', { category: 'tiu-deret' }).expect(409);
  await admin.send('patch', `/admin/questions/${first.id}`, { disabled: false }).expect(200);
  await admin.send('patch', '/admin/settings', { openLicenseOnly: true }).expect(200);
  expect((await admin.send('get', '/admin/settings').expect(200)).body).toEqual({ openLicenseOnly: true, total: 210, openLicense: 105 });
  await admin.send('post', '/practices', { category: 'tiu-deret' }).expect(409);
  await admin.send('patch', '/admin/settings', { openLicenseOnly: false }).expect(200);
  const { id } = (await admin.send('post', '/practices', { category: 'tiu-deret' }).expect(201)).body;
  // Latihan yang sudah berjalan tetap bisa dilanjutkan walaupun soalnya tidak cukup lagi untuk yang baru.
  await admin.send('patch', '/admin/settings', { openLicenseOnly: true }).expect(200);
  expect((await admin.send('post', '/practices', { category: 'tiu-deret' }).expect(201)).body.id).toBe(id);
});

test('gambar butuh masuk, jenisnya dikenali dari isinya, dan nama lain ditolak', async () => {
  const rani = await signIn(app, 'rani');
  const dir = process.env.IMAGE_DIR ?? 'storage/images';
  mkdirSync(dir, { recursive: true });
  const [svg, png] = ['a'.repeat(64), 'b'.repeat(64)];
  writeFileSync(`${dir}/${svg}`, '<svg xmlns="http://www.w3.org/2000/svg"/>');
  writeFileSync(`${dir}/${png}`, Buffer.from('89504e470d0a1a0a', 'hex'));
  const res = await rani.send('get', `/images/${svg}`).expect(200).expect('Content-Type', 'image/svg+xml');
  expect(res.headers['content-security-policy']).toContain('sandbox');
  expect(res.headers['x-content-type-options']).toBe('nosniff');
  expect(res.body.toString()).toContain('<svg');
  await rani.send('get', `/images/${png}`).expect(200).expect('Content-Type', 'image/png');
  await rani.send('get', `/images/${'c'.repeat(64)}`).expect(404);
  await rani.send('get', '/images/..%2F..%2F.env').expect(404);
});

test('tanda %, _, dan garis miring terbalik dicari apa adanya', async () => {
  const admin = await signIn(app, 'admin', 'ADMIN');
  await signIn(app, 'siti_a');
  const total = async (path: string, q: string) => (await admin.send('get', `/admin/${path}?q=${encodeURIComponent(q)}`).expect(200)).body.total as number;
  expect([await total('users', '%'), await total('users', '_'), await total('questions', '%')]).toEqual([0, 1, 0]);
  const { currentRevisionId } = await db.question.findFirstOrThrow();
  await db.questionRevision.update({ where: { id: currentRevisionId! }, data: { body: 'Nilai $\\frac{1}{2}$' } });
  expect(await total('questions', '\\frac')).toBe(1);
  await admin.send('get', '/admin/users?q=%00').expect(400);
  await admin.send('get', '/categories/%00').expect(404);
});
