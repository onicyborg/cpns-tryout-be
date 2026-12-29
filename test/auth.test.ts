import { readdirSync, readFileSync, rmSync } from 'node:fs';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { ipKey } from '../src/auth/auth.guard.js';
import { hashToken } from '../src/auth/crypto.js';
import { MailService } from '../src/mail/mail.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createApp } from './create-app.js';

let app: INestApplication;
let db: PrismaService;
const MAIL = process.env.MAIL_DIR!;
const ORIGIN = process.env.APP_ORIGIN!;
const rani = { name: 'Rani', email: 'rani@example.com', password: 'latihan-cpns', inviteCode: 'TEMAN' };

beforeAll(async () => {
  app = await createApp();
  db = app.get(PrismaService);
});
afterAll(async () => {
  await app.close();
  rmSync(MAIL, { recursive: true, force: true });
});
beforeEach(async () => {
  await db.$executeRaw`TRUNCATE users, invite_codes, rate_limits CASCADE`;
  await db.inviteCode.create({ data: { code: 'TEMAN', maxUses: 5 } });
  rmSync(MAIL, { recursive: true, force: true });
});

let ip = 0;
const post = (path: string, body: object = {}, cookie: string[] = [], from = `10.0.0.${++ip}`) =>
  request(app.getHttpServer()).post(`/api/v1${path}`).set('Origin', ORIGIN).set('x-real-ip', from).set('Cookie', cookie).send(body);
const me = (cookie: string[]) => request(app.getHttpServer()).get('/api/v1/me').set('Cookie', cookie);
const code = (res: request.Response) => res.body.error?.code;
const cookies = (res: request.Response) => ((res.headers['set-cookie'] ?? []) as unknown as string[]).map((c) => c.split(';')[0]!);

async function mails(): Promise<{ subject: string; html: string }[]> {
  await app.get(MailService).idle();
  try {
    return readdirSync(MAIL).sort().map((f) => {
      const html = readFileSync(`${MAIL}/${f}`, 'utf8');
      return { subject: html.match(/<title>(.*?)<\/title>/)![1]!, html };
    });
  } catch {
    return [];
  }
}
const lastToken = async () => (await mails()).at(-1)!.html.match(/href="[^"#]+#([\w-]{43})"/)![1]!;
async function join(user = rani) {
  await post('/auth/register', user).expect(202);
  await post('/auth/verify-email', { token: await lastToken() }).expect(204);
}
const login = async (password = rani.password) => cookies(await post('/auth/login', { email: rani.email, password }).expect(204));

test('daftar, verifikasi, lalu masuk', async () => {
  await post('/auth/register', { ...rani, email: ' Rani@Example.com ', inviteCode: ' teman ' }).expect(202);
  expect(code(await post('/auth/login', rani).expect(403))).toBe('EMAIL_NOT_VERIFIED');

  const token = await lastToken();
  await post('/auth/verify-email', { token }).expect(204);
  expect(code(await post('/auth/verify-email', { token }).expect(400))).toBe('TOKEN_EXPIRED');

  const res = await post('/auth/login', rani).expect(204);
  for (const c of res.headers['set-cookie'] as unknown as string[]) expect(c).toMatch(/HttpOnly; SameSite=Lax/);
  const profile = await me(cookies(res)).expect(200).expect('Cache-Control', 'no-store');
  expect(profile.body).toEqual({ id: expect.any(String), name: 'Rani', email: 'rani@example.com', role: 'USER' });
  expect(await db.inviteCode.findFirst()).toMatchObject({ usedCount: 1 });
});

test('email terdaftar tidak terbongkar dan tidak mengurangi kuota', async () => {
  await join();
  const res = await post('/auth/register', { ...rani, password: 'punya-orang-lain' }).expect(202);
  expect(res.text).toBe((await post('/auth/register', { ...rani, email: 'baru@example.com' }).expect(202)).text);
  expect((await mails()).map((m) => m.subject)).toContain('Kamu sudah punya akun Jitu');
  expect(await db.inviteCode.findFirst()).toMatchObject({ usedCount: 2 });
  await login();

  const before = (await mails()).length;
  await post('/auth/forgot-password', { email: 'tidak-ada@example.com' }).expect(202);
  expect(await mails()).toHaveLength(before);
});

test('kode undangan terakhir hanya bisa dipakai satu orang', async () => {
  await db.inviteCode.updateMany({ data: { maxUses: 1 } });
  const results = await Promise.all(['a', 'b', 'c'].map((n) => post('/auth/register', { ...rani, email: `${n}@example.com` })));
  expect(results.map((r) => r.status).sort()).toEqual([202, 400, 400]);
  expect(await db.user.count()).toBe(1);
  expect(await mails()).toHaveLength(1);
});

test('dua tab yang memperbarui bersamaan tetap masuk', async () => {
  await join();
  const old = await login();
  const [a, b] = await Promise.all([post('/auth/refresh', {}, old), post('/auth/refresh', {}, old)]);
  expect([a.status, b.status]).toEqual([204, 204]);
  const refresh = (r: request.Response) => cookies(r).find((c) => c.startsWith('jitu_refresh'));
  expect(refresh(a)).toBe(refresh(b));
  await post('/auth/refresh', {}, cookies(a)).expect(204);
});

test('token lama yang dipakai ulang setelah 10 detik mencabut sesinya', async () => {
  await join();
  const old = await login();
  const fresh = cookies(await post('/auth/refresh', {}, old).expect(204));
  await db.session.updateMany({ data: { rotatedAt: new Date(Date.now() - 11_000) } });
  await post('/auth/refresh', {}, old).expect(401);
  await me(fresh).expect(401);
  await post('/auth/refresh', {}, fresh).expect(401);
});

test('keluar dan penonaktifan akun langsung berlaku', async () => {
  await join();
  const [first, second] = [await login(), await login()];
  await post('/auth/logout', {}, first).expect(204);
  await me(first).expect(401);
  await me(second).expect(200);
  await db.user.updateMany({ data: { disabledAt: new Date() } });
  await me(second).expect(401);
  await post('/auth/refresh', {}, second).expect(401);
  expect(code(await post('/auth/login', rani))).toBe('ACCOUNT_DISABLED');
  expect(code(await post('/auth/login', { ...rani, password: 'salah-sekali' }))).toBe('INVALID_CREDENTIALS');
});

test('atur ulang kata sandi mengeluarkan semua perangkat dan membatalkan tautan lama', async () => {
  await join();
  const device = await login();
  await post('/auth/forgot-password', { email: rani.email }).expect(202);
  const first = await lastToken();
  expect(code(await post('/auth/forgot-password', { email: rani.email }).expect(429))).toBe('RATE_LIMITED');
  await db.rateLimit.deleteMany();
  await post('/auth/forgot-password', { email: rani.email }).expect(202);
  const second = await lastToken();
  await post('/auth/reset-password', { token: first, password: 'kata-sandi-baru' }).expect(400);
  await post('/auth/verify-email', { token: second }).expect(400);
  await post('/auth/reset-password', { token: second, password: 'kata-sandi-baru' }).expect(204);
  await me(device).expect(401);
  await login('kata-sandi-baru');
});

test('tautan kedaluwarsa setelah 60 menit', async () => {
  await post('/auth/register', rani).expect(202);
  const token = await lastToken();
  await db.emailToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1) } });
  expect(code(await post('/auth/verify-email', { token }).expect(400))).toBe('TOKEN_EXPIRED');
  await post('/auth/resend-verification', { email: rani.email }).expect(202);
  await post('/auth/verify-email', { token: await lastToken() }).expect(204);
});

test('ganti kata sandi hanya mengeluarkan perangkat lain', async () => {
  await join();
  const [here, other] = [await login(), await login()];
  const wrong = await post('/me/password', { currentPassword: 'salah', newPassword: 'kata-sandi-baru' }, here).expect(400);
  expect(wrong.body.error.fields).toHaveProperty('currentPassword');
  await post('/me/password', { currentPassword: rani.password, newPassword: 'kata-sandi-baru' }, here).expect(204);
  await me(here).expect(200);
  await me(other).expect(401);
});

test('lima kali gagal mengunci email itu dari alamat yang sama, dan yang berhasil tidak dihitung', async () => {
  await join();
  for (let i = 0; i < 6; i++) await login();
  const wrong = () => post('/auth/login', { ...rani, password: 'salah-sekali' }, [], '10.1.0.1');
  const statuses = (await Promise.all(Array.from({ length: 8 }, wrong))).map((r) => r.status).sort();
  expect(statuses).toEqual([401, 401, 401, 401, 401, 429, 429, 429]);
  expect(code(await post('/auth/login', rani, [], '10.1.0.1'))).toBe('RATE_LIMITED');
  // Pemilik akun di alamat lain tidak ikut terkunci.
  await login();
});

test('tebakan dari banyak alamat tetap dibatasi per email', async () => {
  await join();
  const statuses = (await Promise.all(Array.from({ length: 24 }, () => post('/auth/login', { ...rani, password: 'salah-sekali' })))).map((r) => r.status);
  expect(statuses.filter((s) => s === 401)).toHaveLength(20);
});

test('satu blok IPv6 dihitung sebagai satu alamat', () => {
  expect(ipKey('2001:db8:1:2::5')).toBe(ipKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd'));
  expect(ipKey('2001:db8::5')).toBe('2001:db8:0:0::/64');
  expect(ipKey('2001:db8:1:3::5')).not.toBe(ipKey('2001:db8:1:2::5'));
  for (const v4 of ['203.0.113.7', '::ffff:203.0.113.7']) expect(ipKey(v4)).toBe(v4);
});

test('satu alamat tidak bisa mengirim email ke banyak orang', async () => {
  const send = (i: number) => post('/auth/forgot-password', { email: `orang${i}@example.com` }, [], '10.1.0.2');
  const statuses = (await Promise.all(Array.from({ length: 23 }, (_, i) => send(i)))).map((r) => r.status);
  expect(statuses.filter((s) => s === 202)).toHaveLength(20);
});

test('permintaan tanpa login dibatasi per alamat', async () => {
  const statuses: number[] = [];
  // Dua putaran, karena hitungannya mulai lagi kalau menitnya berganti di tengah.
  for (let round = 0; round < 2 && !statuses.includes(429); round++)
    for (let i = 0; i < 31; i++) statuses.push(...(await Promise.all(Array.from({ length: 10 }, () => post('/auth/refresh', {}, [], '10.1.0.3')))).map((r) => r.status));
  expect(statuses).toContain(429);
});

test('nama pendaftar tidak ikut terkirim ke email yang belum terbukti miliknya', async () => {
  await post('/auth/register', { ...rani, name: 'Klaim di jahat.example' }).expect(202);
  await post('/auth/resend-verification', { email: rani.email }).expect(202);
  await post('/auth/forgot-password', { email: rani.email }).expect(202);
  const sent = await mails();
  expect(sent).toHaveLength(3);
  for (const { html } of sent) expect(html).not.toContain('jahat.example');
});

test('permintaan dari situs lain dan isian salah ditolak', async () => {
  const foreign = await request(app.getHttpServer()).post('/api/v1/auth/login').set('Origin', 'https://jahat.example').send(rani).expect(403);
  expect(code(foreign)).toBe('BAD_ORIGIN');
  const bad = await post('/auth/register', { name: ' ', email: 'x', password: 'pendek', inviteCode: '' }).expect(400);
  expect(Object.keys(bad.body.error.fields).sort()).toEqual(['email', 'inviteCode', 'name', 'password']);
});

test('token dan kata sandi hanya disimpan sebagai hash', async () => {
  await join();
  const refresh = (await login()).find((c) => c.startsWith('jitu_refresh'))!.split('=')[1]!;
  const session = await db.session.findFirstOrThrow();
  expect(session.refreshHash).toBe(hashToken(refresh));
  expect((await db.user.findFirstOrThrow()).passwordHash).toMatch(/^\$argon2id\$/);
});

test('setelah lima kali gagal, atur ulang kata sandi langsung membuka kuncinya', async () => {
  await join();
  for (let i = 0; i < 5; i++) await post('/auth/login', { ...rani, password: 'salah-sekali' }, [], '10.1.0.4').expect(401);
  await post('/auth/login', rani, [], '10.1.0.4').expect(429);
  await post('/auth/forgot-password', { email: rani.email }).expect(202);
  await post('/auth/reset-password', { token: await lastToken(), password: 'kata-sandi-baru' }).expect(204);
  await post('/auth/login', { ...rani, password: 'kata-sandi-baru' }, [], '10.1.0.4').expect(204);
});

test('nama tanpa huruf dan karakter nol dijawab 400', async () => {
  for (const name of ['\u200b\u200b', 'a\nb', 'a\u0000b', '...']) expect(Object.keys((await post('/auth/register', { ...rani, name }).expect(400)).body.error.fields)).toEqual(['name']);
  await post('/auth/register', { ...rani, inviteCode: 'TEMAN\u0000' }).expect(400);
  await post('/auth/register', { ...rani, name: "Ni Luh D'Ayu 2" }).expect(202);
});
