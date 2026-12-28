import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, expect, test } from 'vitest';
import { loadEnv } from '../src/config/env.js';
import { BankError, readBank } from '../src/content/bank.js';
import { parseBlueprint, readBlueprint } from '../src/content/blueprint.js';
import { importBank } from '../src/content/import.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

const db = new PrismaService(loadEnv());
const blueprint = readBlueprint('blueprints/2026.json');
const root = mkdtempSync(join(tmpdir(), 'jitu-bank-'));
const images = join(root, 'images');
afterAll(async () => {
  rmSync(root, { recursive: true });
  await db.$disconnect();
});

const opsi = { A: 'satu', B: 'dua', C: 'tiga', D: 'empat', E: 'lima' };
type Item = Record<string, unknown> & { id: string };
let items: Item[];
let mutu: Record<string, unknown>;
let soal: Record<string, unknown>;

function write() {
  const save = (name: string, value: unknown) => writeFileSync(join(root, name), JSON.stringify(value));
  save('all_questions.json', items);
  save('mutu.json', mutu);
  save('ditahan.json', {});
  save('kategori.json', {
    materi: blueprint.subtests.flatMap((s) => s.categories.map((id) => ({ id, subtes: s.id, nama: id, submateri: id === 'tiu-deret' ? [{ id: 'deret-angka', nama: 'Deret angka' }] : [] }))),
    soal,
  });
}
const run = async () => {
  write();
  return importBank(db, blueprint, readBank(root, blueprint), images);
};

beforeEach(async () => {
  await db.$executeRaw`TRUNCATE users, blueprints, categories, import_runs CASCADE`;
  mkdirSync(join(root, 'bank/TIU-1/gambar'), { recursive: true });
  writeFileSync(join(root, 'bank/TIU-1/gambar/soal.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  items = [
    { id: 'TIU-1', subtes: 'TIU', soal: 'Lanjutkan 2, 4, 6', opsi, kunci: 'B', pembahasan: 'x', sumber: 's', gambar_lokal: ['gambar/soal.svg'] },
    { id: 'TKP-1', subtes: 'TKP', soal: 'Sikapmu', opsi, kunci: 'A', pembahasan: '', sumber: 's' },
    { id: 'TWK-1', subtes: 'TWK', soal: 'Ditahan', opsi, kunci: 'A', pembahasan: '', sumber: 's' },
  ];
  mutu = {
    'TIU-1': { layak_simulasi: true, masalah: [] },
    'TKP-1': { layak_simulasi: true, masalah: ['tanpa_lisensi_terbuka'], bobot: { A: 5, B: 4, C: 3, D: 2, E: 1 } },
    'TWK-1': { layak_simulasi: false, masalah: ['ditahan'] },
  };
  soal = { 'TIU-1': { materi: 'tiu-deret', submateri: 'deret-angka' }, 'TKP-1': { materi: 'tkp-tik' }, 'TWK-1': { materi: 'twk-integritas' } };
});

test('hanya soal layak yang masuk, lengkap dengan kunci, bobot, dan gambarnya', async () => {
  expect(await run()).toEqual({ questions: 2, added: 2, revised: 0, moved: 0, removed: 0, images: 1 });
  const rows = await db.question.findMany({ include: { currentRevision: true, category: true, subcategory: true }, orderBy: { code: 'asc' } });
  expect(rows.map((r) => [r.code, r.category.code, r.subcategory?.code, r.openLicense])).toEqual([
    ['TIU-1', 'tiu-deret', 'deret-angka', true],
    ['TKP-1', 'tkp-tik', undefined, false],
  ]);
  expect(rows[0]!.currentRevision).toMatchObject({ answerKey: 'B', weights: null });
  expect(rows[1]!.currentRevision).toMatchObject({ answerKey: null, weights: { A: 5, B: 4, C: 3, D: 2, E: 1 } });
  const { hash } = (rows[0]!.currentRevision!.images as { body: { hash: string }[] }).body[0]!;
  expect(existsSync(join(images, hash))).toBe(true);
  expect(await db.blueprint.findFirst({ where: { active: true } })).toMatchObject({ code: '2026' });
});

test('impor ulang tidak membuat revisi baru, dan perubahan isi menyimpan revisi lama', async () => {
  await run();
  expect(await run()).toMatchObject({ added: 0, revised: 0, moved: 0, removed: 0 });
  items[0]!.soal = 'Lanjutkan 2, 4, 8';
  expect(await run()).toMatchObject({ added: 0, revised: 1 });
  const q = await db.question.findUniqueOrThrow({ where: { code: 'TIU-1' }, include: { revisions: { orderBy: { id: 'asc' } }, currentRevision: true } });
  expect(q.revisions.map((r) => r.body)).toEqual(['Lanjutkan 2, 4, 6', 'Lanjutkan 2, 4, 8']);
  expect(q.currentRevision!.body).toBe('Lanjutkan 2, 4, 8');
});

test('soal yang hilang tidak dihapus, dan soal yang dimatikan admin tetap mati', async () => {
  await run();
  await db.question.update({ where: { code: 'TKP-1' }, data: { disabledAt: new Date(), disabledReason: 'uji' } });
  const [first] = items.splice(0, 1);
  expect(await run()).toMatchObject({ removed: 1 });
  expect(await db.question.findUnique({ where: { code: 'TIU-1' } })).toMatchObject({ eligible: false });
  items.push(first!);
  expect(await run()).toMatchObject({ added: 0, moved: 1, removed: 0 });
  expect((await db.question.findUnique({ where: { code: 'TKP-1' } }))!.disabledAt).not.toBeNull();
});

test('satu kesalahan membatalkan semuanya dan semua kesalahan disebutkan', () => {
  items[0]!.kunci = 'F';
  soal['TKP-1'] = { materi: 'tkp-tidak-ada' };
  write();
  try {
    readBank(root, blueprint);
    expect.unreachable();
  } catch (e) {
    expect(e).toBeInstanceOf(BankError);
    expect((e as BankError).problems.join('\n')).toMatch(/TIU-1: kunci[\s\S]*TKP-1: kategori/);
  }
});

test('menolak gambar berisi skrip atau di luar folder soal', () => {
  writeFileSync(join(root, 'bank/TIU-1/gambar/soal.svg'), '<svg onload="alert(1)"/>');
  write();
  expect(() => readBank(root, blueprint)).toThrow(/skrip/);
  items[0]!.gambar_lokal = ['../../mutu.json'];
  write();
  expect(() => readBank(root, blueprint)).toThrow(/tidak didukung/);
});

test('kisi-kisi 2026 sesuai PRD dan urutan subtes yang salah ditolak', () => {
  expect(blueprint.subtests.map((s) => [s.questions, s.threshold, s.categories.length])).toEqual([[30, 65, 5], [35, 80, 10], [45, 166, 6]]);
  const raw = JSON.parse(readFileSync('blueprints/2026.json', 'utf8'));
  expect(() => parseBlueprint({ ...raw, subtests: raw.subtests.toReversed() })).toThrow(/berurutan/);
});
