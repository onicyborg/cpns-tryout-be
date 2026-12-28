import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { pickQuestions, type Candidate } from '../src/attempts/compose.js';
import { pointsFor, weakest } from '../src/attempts/scoring.js';
import { TryoutsService } from '../src/attempts/tryouts.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createApp } from './create-app.js';
import { seedQuestions, SECRET, signIn, WEIGHTS } from './fixtures.js';

let app: INestApplication;
let db: PrismaService;
beforeAll(async () => {
  app = await createApp();
  db = app.get(PrismaService);
  await seedQuestions(db, 10);
});
afterAll(() => app.close());
beforeEach(() => db.$executeRaw`TRUNCATE users, app_settings CASCADE`);

type User = Awaited<ReturnType<typeof signIn>>;
const start = async (user: User, mode = 'TWK') => (await user.send('post', '/tryouts', { mode }).expect(201)).body.id as string;
const answerAll = (attemptId: string, answer: string) => db.attemptQuestion.updateMany({ where: { attemptId }, data: { answer } });
const expire = (id: string) => db.attempt.update({ where: { id }, data: { endsAt: new Date(Date.now() - 1000) } });
const code = (res: { body: { error?: { code: string } } }) => res.body.error?.code;

test('soal dibagi rata, sisanya acak, lalu ditambal dari kategori lain dan soal terlama', () => {
  const make = (category: string, n: number, seen = false): Candidate[] =>
    Array.from({ length: n }, (_, i) => ({ id: `${category}${i}${seen}`, revisionId: '', category, lastSeenAt: seen ? new Date(1000 * (i + 1)) : null }));
  const count = (rows: Candidate[], c: string) => rows.filter((r) => r.category === c).length;

  const even = pickQuestions([...make('a', 9), ...make('b', 9), ...make('c', 9)], ['a', 'b', 'c'], 10);
  expect(['a', 'b', 'c'].map((c) => count(even, c)).sort()).toEqual([3, 3, 4]);
  expect(new Set(even.map((q) => q.id)).size).toBe(10);

  const borrowed = pickQuestions([...make('a', 1), ...make('b', 9), ...make('a', 5, true)], ['a', 'b'], 8);
  expect([count(borrowed, 'a'), count(borrowed, 'b')]).toEqual([1, 7]);

  const reused = pickQuestions([...make('a', 1), ...make('a', 5, true)], ['a'], 3);
  expect(reused.map((q) => q.id).sort()).toEqual(['a0false', 'a0true', 'a1true']);
  expect(() => pickQuestions(make('a', 2), ['a'], 3)).toThrow('belum cukup');
});

test('penilaian KEY, WEIGHT, kosong, dan kategori terlemah', () => {
  const key = { answerKey: 'B', weights: null };
  expect([pointsFor('B', key), pointsFor('A', key), pointsFor(null, key)]).toEqual([5, 0, 0]);
  const tkp = { answerKey: null, weights: WEIGHTS };
  expect([pointsFor('E', tkp), pointsFor('A', tkp), pointsFor(null, tkp)]).toEqual([5, 1, 0]);
  const row = (name: string, questions: number, points: number) => ({ code: name, name, subtest: 'TIU' as const, questions, points });
  const rows = [row('penuh', 9, 45), row('sedikit', 2, 0), row('seri', 5, 10), row('seri-banyak', 10, 20), row('sedang', 5, 20)];
  expect(weakest(rows, 5).map((r) => r.code)).toEqual(['seri-banyak', 'seri', 'sedang']);
});

test('simulasi penuh: 110 soal berurutan, tanpa kunci, lalu dinilai sekali', async () => {
  const rani = await signIn(app, 'rani');
  const id = await start(rani, 'FULL');
  const exam = await rani.send('get', `/tryouts/${id}`).expect(200);
  const { questions } = exam.body;
  expect(questions.map((q: { subtest: string }) => q.subtest)).toEqual([...Array(30).fill('TWK'), ...Array(35).fill('TIU'), ...Array(45).fill('TKP')]);
  expect(Object.keys(questions[0]).sort()).toEqual(['answer', 'body', 'category', 'images', 'options', 'position', 'subtest']);
  expect(exam.text).not.toContain(SECRET);
  expect(new Date(exam.body.endsAt).getTime() - new Date(exam.body.startedAt).getTime()).toBe(100 * 60_000);

  expect(code(await rani.send('get', `/tryouts/${id}/result`).expect(409))).toBe('ATTEMPT_ACTIVE');
  expect(code(await rani.send('get', `/tryouts/${id}/questions/1/review`).expect(409))).toBe('ATTEMPT_ACTIVE');
  expect(code(await rani.send('post', `/tryouts/${id}/finish`).expect(409))).toBe('UNANSWERED_REMAIN');

  await answerAll(id, 'B');
  await rani.send('put', `/tryouts/${id}/questions/1/answer`, { answer: 'C' }).expect(200);
  await Promise.all([rani.send('post', `/tryouts/${id}/finish`).expect(204), rani.send('post', `/tryouts/${id}/finish`).expect(204)]);

  const { body } = await rani.send('get', `/tryouts/${id}/result`).expect(200);
  expect(body.finishReason).toBe('SUBMITTED');
  expect(body.scores).toMatchObject({ points: 29 * 5 + 175 + 90, max: 550, passed: false });
  expect(body.scores.subtests[2]).toEqual({ subtest: 'TKP', points: 90, max: 225, threshold: 166, passed: false });
  expect(body.weakest).toHaveLength(3);
  expect(body.weakest.every((c: { subtest: string }) => c.subtest === 'TKP')).toBe(true);

  const review = (await rani.send('get', `/tryouts/${id}/questions/1/review`).expect(200)).body;
  expect(review).toMatchObject({ answer: 'C', points: 0, answerKey: 'B', explanation: SECRET, revised: false });
  expect(code(await rani.send('put', `/tryouts/${id}/questions/1/answer`, { answer: 'B' }).expect(409))).toBe('ATTEMPT_ENDED');
  expect(code(await rani.send('get', `/tryouts/${id}`).expect(409))).toBe('ATTEMPT_ENDED');
});

test('dua Mulai bersamaan menghasilkan satu tryout', async () => {
  const rani = await signIn(app, 'rani');
  const results = await Promise.all([1, 2, 3].map(() => rani.send('post', '/tryouts', { mode: 'TIU' })));
  expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  expect(code(results.find((r) => r.status === 409)!)).toBe('TRYOUT_ALREADY_ACTIVE');
});

test('tryout berikutnya mendahulukan soal yang belum pernah didapat', async () => {
  const rani = await signIn(app, 'rani');
  const ids = async (attemptId: string) => (await db.attemptQuestion.findMany({ where: { attemptId } })).map((q) => q.questionId);
  const first = await start(rani);
  await expire(first);
  const second = await start(rani);
  const [a, b] = [await ids(first), await ids(second)];
  // 50 soal TWK: 20 yang tersisa habis dulu, 10 sisanya mengulang.
  expect(b.filter((id) => !a.includes(id))).toHaveLength(20);
  expect(new Set(b).size).toBe(30);
});

test('waktu habis: jawaban ditolak, yang kosong bernilai nol, dan penilaian tidak dobel', async () => {
  const rani = await signIn(app, 'rani');
  const id = await start(rani);
  await rani.send('put', `/tryouts/${id}/questions/1/answer`, { answer: 'B' }).expect(200);
  await expire(id);
  const [late, finish] = await Promise.all([rani.send('put', `/tryouts/${id}/questions/2/answer`, { answer: 'B' }), rani.send('post', `/tryouts/${id}/finish`), app.get(TryoutsService, { strict: false }).closeExpired()]);
  expect([late.status, code(late), finish.status]).toEqual([409, 'ATTEMPT_ENDED', 204]);
  const { body } = await rani.send('get', `/tryouts/${id}/result`).expect(200);
  expect(body).toMatchObject({ finishReason: 'TIME_UP', scores: { points: 5, passed: false } });
  const { endsAt, finishedAt } = await db.attempt.findUniqueOrThrow({ where: { id } });
  expect(finishedAt).toEqual(endsAt);
});

test('tryout dan latihan orang lain dijawab 404', async () => {
  const [rani, bagas] = [await signIn(app, 'rani'), await signIn(app, 'bagas')];
  const id = await start(rani);
  const practice = (await rani.send('post', '/practices', { category: 'tiu-deret' }).expect(201)).body.id;
  await bagas.send('get', `/tryouts/${id}`).expect(404);
  await bagas.send('put', `/tryouts/${id}/questions/1/answer`, { answer: 'A' }).expect(404);
  await bagas.send('post', `/tryouts/${id}/finish`).expect(404);
  await bagas.send('get', `/practices/${practice}`).expect(404);
  await bagas.send('post', `/practices/${practice}/questions/1/answer`, { answer: 'A' }).expect(404);
  await rani.send('get', `/tryouts/${practice}`).expect(404);
  await rani.send('get', '/tryouts/bukan-id').expect(404);
  await rani.send('put', `/tryouts/${id}/questions/99/answer`, { answer: 'A' }).expect(404);
  await rani.send('put', `/tryouts/${id}/questions/1/answer`, { answer: 'Z' }).expect(400);
});

test('latihan: pembahasan baru terbuka setelah dijawab, tidak bisa diubah, dan bisa dilanjutkan', async () => {
  const rani = await signIn(app, 'rani');
  const begin = async () => (await rani.send('post', '/practices', { category: 'tkp-tik' }).expect(201)).body.id as string;
  const id = await begin();
  expect(await begin()).toBe(id);
  const before = await rani.send('get', `/practices/${id}`).expect(200);
  expect(before.text).not.toContain(SECRET);
  expect(before.body.questions).toHaveLength(10);

  const twice = await Promise.all([1, 2].map(() => rani.send('post', `/practices/${id}/questions/1/answer`, { answer: 'D' })));
  expect(twice.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(twice.find((r) => r.status === 200)!.body).toMatchObject({ points: 4, review: { explanation: SECRET, weights: WEIGHTS } });
  for (let p = 2; p <= 10; p++) await rani.send('post', `/practices/${id}/questions/${p}/answer`, { answer: 'E' }).expect(200);

  const after = (await rani.send('get', `/practices/${id}`).expect(200)).body;
  expect(after).toMatchObject({ status: 'FINISHED', scores: { points: 49, max: 50, correct: 9, questions: 10 } });
  expect(await begin()).not.toBe(id);
});

test('beranda dan riwayat', async () => {
  const rani = await signIn(app, 'rani');
  expect((await rani.send('get', '/home').expect(200)).body).toMatchObject({ active: null, recent: [], weakest: [], examStartsOn: '2027-02-02' });
  const id = await start(rani);
  await rani.send('put', `/tryouts/${id}/questions/3/answer`, { answer: 'A' }).expect(200);
  expect((await rani.send('get', '/home').expect(200)).body.active).toMatchObject({ id, mode: 'TWK', questions: 30, answered: 1 });
  await expire(id);
  const home = (await rani.send('get', '/home').expect(200)).body;
  expect(home.active).toBeNull();
  expect(home.recent).toHaveLength(1);
  expect(home.weakest).toHaveLength(3);
  expect((await rani.send('get', '/history?mode=TWK').expect(200)).body).toMatchObject({ total: 1, items: [{ id, mode: 'TWK' }] });
  expect((await rani.send('get', '/history?mode=TIU').expect(200)).body.total).toBe(0);
  await rani.send('post', '/practices', { category: 'tiu-deret' }).expect(201);
  expect((await rani.send('get', '/history?kind=PRACTICE').expect(200)).body).toMatchObject({ total: 1, items: [{ status: 'ACTIVE', answered: 0, questions: 10 }] });
});
