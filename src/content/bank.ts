import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { Blueprint } from './blueprint.js';

const LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;
const letter = z.enum(LETTERS);
const byLetter = <T extends z.ZodType>(value: T) => z.strictObject({ A: value, B: value, C: value, D: value, E: value });
const subtest = z.enum(['TWK', 'TIU', 'TKP']);
const optionalText = z.string().nullish();

const rawQuestion = z.object({
  id: z.string(),
  subtes: subtest,
  soal: z.string().trim().min(1),
  opsi: byLetter(z.string().trim().min(1)),
  kunci: letter,
  pembahasan: z.string(),
  trik: optionalText,
  sumber: z.string(),
  url: optionalText,
  atribusi: z.unknown().optional(),
  referensi: z.unknown().optional(),
  lisensi: optionalText,
  gambar: z.array(z.string()).nullish(),
  gambar_lokal: z.array(z.string()).nullish(),
  gambar_opsi_lokal: z.partialRecord(letter, z.string()).nullish(),
});
const quality = z.record(
  z.string(),
  z.object({
    layak_simulasi: z.boolean(),
    masalah: z.array(z.string()),
    bobot: byLetter(z.int().min(1).max(5)).optional(),
  }),
);
const taxonomy = z.object({
  materi: z.array(
    z.object({ id: z.string(), subtes: subtest, nama: z.string(), submateri: z.array(z.object({ id: z.string(), nama: z.string() })) }),
  ),
  soal: z.record(z.string(), z.object({ materi: z.string(), submateri: optionalText })),
});

export type ImageRef = { hash: string; type: string };
export type BankQuestion = {
  code: string;
  category: string;
  subcategory: string | null;
  openLicense: boolean;
  /** Berubah kalau isi soal berubah; menentukan perlu tidaknya revisi baru. */
  hash: string;
  revision: {
    body: string;
    options: Record<string, string>;
    images: { body: ImageRef[]; options: Record<string, ImageRef> };
    answerKey: string | null;
    weights: Record<string, number> | null;
    explanation: string;
    quickTip: string | null;
    source: { name: string; url: string | null; attribution: unknown; reference: unknown };
    license: string | null;
  };
};
export type BankCategory = { code: string; subtest: z.infer<typeof subtest>; name: string; order: number; subcategories: { code: string; name: string }[] };
export type Bank = { categories: BankCategory[]; questions: BankQuestion[]; images: Map<string, { path: string; type: string }> };

export class BankError extends Error {
  constructor(readonly problems: string[]) {
    super(`${problems.length} masalah di bank soal:\n${problems.slice(0, 50).join('\n')}`);
  }
}

const IMAGE_TYPES: Record<string, string> = { '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png' };
const UNSAFE_SVG = /<script|<foreignObject|\son\w+\s*=|javascript:|(?:href|src)\s*=\s*["'](?!#|data:image\/)/i;
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

/** Membaca dan memeriksa seluruh bank. Tidak menulis apa pun ke folder bank. */
export function readBank(dir: string, blueprint: Blueprint): Bank {
  const json = (name: string): unknown => JSON.parse(readFileSync(join(dir, name), 'utf8'));
  const problems: string[] = [];
  const grades = quality.parse(json('mutu.json'));
  const tax = taxonomy.parse(json('kategori.json'));
  const withheld = z.record(z.string(), z.string()).parse(json('ditahan.json'));
  const raw = z.array(z.looseObject({ id: z.string() })).parse(json('all_questions.json'));

  const materials = new Map(tax.materi.map((m) => [m.id, m]));
  const categories: BankCategory[] = [];
  for (const st of blueprint.subtests) {
    st.categories.forEach((code, i) => {
      const m = materials.get(code);
      if (!m || m.subtes !== st.id) return void problems.push(`${code}: tidak ada di kategori.json untuk ${st.id}`);
      categories.push({ code, subtest: st.id, name: m.nama, order: i + 1, subcategories: m.submateri.map((s) => ({ code: s.id, name: s.nama })) });
    });
  }
  const byCode = new Map(categories.map((c) => [c.code, c]));

  const images: Bank['images'] = new Map();
  const readImage = (id: string, file: string): ImageRef | null => {
    const root = resolve(dir, 'bank', id);
    const path = resolve(root, file);
    const type = IMAGE_TYPES[extname(path).toLowerCase()];
    if (!path.startsWith(root + sep) || !type || !existsSync(path)) {
      problems.push(`${id}: gambar ${file} tidak ada atau tidak didukung`);
      return null;
    }
    const data = readFileSync(path);
    if (type === 'image/svg+xml' && UNSAFE_SVG.test(data.toString('utf8'))) problems.push(`${id}: ${file} memuat skrip atau tautan luar`);
    const hash = sha256(data);
    images.set(hash, { path, type });
    return { hash, type };
  };

  const questions: BankQuestion[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const code = item.id;
    if (seen.has(code)) problems.push(`${code}: ID ganda`);
    seen.add(code);
    const grade = grades[code];
    if (!grade) {
      problems.push(`${code}: tidak ada di mutu.json`);
      continue;
    }
    if (!grade.layak_simulasi) continue;
    if (withheld[code]) problems.push(`${code}: layak, tetapi ada di ditahan.json`);

    const parsed = rawQuestion.safeParse(item);
    if (!parsed.success) {
      problems.push(...parsed.error.issues.map((i) => `${code}: ${i.path.join('.')} ${i.message}`));
      continue;
    }
    const q = parsed.data;
    const place = tax.soal[code];
    const category = place && byCode.get(place.materi);
    if (!category || category.subtest !== q.subtes) {
      problems.push(`${code}: kategori ${place?.materi ?? '(kosong)'} tidak sesuai kisi-kisi`);
      continue;
    }
    const subcategory = place.submateri ?? null;
    if (subcategory && !category.subcategories.some((s) => s.code === subcategory)) problems.push(`${code}: submateri ${subcategory} tidak dikenal`);

    const isTkp = q.subtes === 'TKP';
    if (isTkp && !grade.bobot) problems.push(`${code}: bobot TKP tidak ada`);
    if (isTkp && grade.bobot && grade.bobot[q.kunci] !== 5) problems.push(`${code}: kunci bukan opsi bernilai 5`);
    if (q.gambar?.length && !q.gambar_lokal?.length) problems.push(`${code}: gambar belum tersimpan di bank`);

    const optionImages: Record<string, ImageRef> = {};
    for (const [key, file] of Object.entries(q.gambar_opsi_lokal ?? {})) {
      const ref = readImage(code, file);
      if (ref) optionImages[key] = ref;
    }
    const revision: BankQuestion['revision'] = {
      body: q.soal,
      options: q.opsi,
      images: { body: (q.gambar_lokal ?? []).flatMap((f) => readImage(code, f) ?? []), options: optionImages },
      answerKey: isTkp ? null : q.kunci,
      weights: isTkp ? (grade.bobot ?? null) : null,
      explanation: q.pembahasan.trim(),
      quickTip: q.trik?.trim() || null,
      source: { name: q.sumber, url: q.url || null, attribution: q.atribusi ?? null, reference: q.referensi ?? null },
      license: q.lisensi || null,
    };
    questions.push({
      code,
      category: category.code,
      subcategory,
      openLicense: !grade.masalah.includes('tanpa_lisensi_terbuka'),
      hash: sha256(JSON.stringify(revision)),
      revision,
    });
  }
  if (problems.length) throw new BankError(problems);
  return { categories, questions, images };
}
