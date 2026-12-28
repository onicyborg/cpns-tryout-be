import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createApp } from './create-app.js';
import { seedQuestions, signIn } from './fixtures.js';

/** Target SRS bagian 9. Dijalankan terpisah lewat `pnpm test:load` karena menghapus isi jitu_test dan memakan waktu. */
const USERS = 100, SAVES = 20;
const p95 = (times: number[]) => Math.round(times.toSorted((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]!);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

let app: INestApplication;
let users: Awaited<ReturnType<typeof signIn>>[];

beforeAll(async () => {
  app = await createApp();
  await app.listen(0);
  await seedQuestions(app.get(PrismaService), 240);
  users = await Promise.all(Array.from({ length: USERS }, (_, i) => signIn(app, `beban${i}`)));
}, 60_000);
afterAll(() => app.close());

async function timed(times: number[], status: number, call: () => Promise<{ status: number; body: { id: string } }>) {
  const start = performance.now();
  const res = await call();
  times.push(performance.now() - start);
  expect(res.status).toBe(status);
  return res.body;
}

it('100 orang mengerjakan simulasi bersamaan', async () => {
  const starts: number[] = [], saves: number[] = [], results: number[] = [];
  const ids = await Promise.all(users.map((u) => timed(starts, 201, async () => u.send('post', '/tryouts', { mode: 'FULL' }))));
  await Promise.all(users.map(async (u, i) => {
    await pause(Math.random() * 1000);
    for (let n = 1; n <= SAVES; n++) {
      await timed(saves, 200, async () => u.send('put', `/tryouts/${ids[i]!.id}/questions/${n}/answer`, { answer: 'B' }));
      await pause(500 + Math.random() * 1000);
    }
  }));
  // Semua waktu habis bersamaan, lalu semua membuka hasil: setiap permintaan ikut menutup dan menilai.
  await app.get(PrismaService).$executeRaw`UPDATE attempts SET started_at = now() - interval '2 hours', ends_at = now() - interval '1 second'`;
  await Promise.all(users.map((u, i) => timed(results, 200, async () => u.send('get', `/tryouts/${ids[i]!.id}/result`))));
  console.log(`p95 mulai ${p95(starts)} ms, p95 simpan ${p95(saves)} ms dari ${saves.length} jawaban, p95 hasil ${p95(results)} ms`);
  expect(p95(starts)).toBeLessThan(2000);
  expect(p95(saves)).toBeLessThan(300);
  expect(p95(results)).toBeLessThan(2000);
}, 90_000);
