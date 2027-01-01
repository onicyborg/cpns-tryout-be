import { z } from 'zod';

export const letter = z.enum(['A', 'B', 'C', 'D', 'E']);
export const byLetter = <T extends z.ZodType>(value: T) => z.strictObject({ A: value, B: value, C: value, D: value, E: value });
const text = z.string().trim().min(1);

/**
 * Bahan gambar untuk pemutar langkah (SRS bagian 8). `at` adalah nomor langkah,
 * mulai dari 1, saat bagian itu muncul.
 */
const at = z.int().min(1);
/**
 * Potongan gambar soal untuk satu sel tabel. `from` adalah gambar soal atau gambar opsi, `size` ukuran aslinya,
 * dan `box` kotak yang ditampilkan (x, y, lebar, tinggi). Saat diimpor, `from` diganti `hash`.
 */
const cellImage = z
  .strictObject({ from: z.enum(['soal', ...letter.options]), size: z.tuple([z.int().min(1), z.int().min(1)]), box: z.tuple([z.int().min(0), z.int().min(0), z.int().min(1), z.int().min(1)]) })
  .refine(({ size: [w, h], box: [x, y, bw, bh] }) => x + bw <= w && y + bh <= h, 'potongan keluar dari gambar');
const visual = z.discriminatedUnion('type', [
  /**
   * Deret dengan baris selisih atau operasi di bawahnya. `from` adalah indeks suku pertama yang dihubungkan;
   * setengah berarti di antara dua suku, jadi label pas di bawah satu suku. Jarak antarlabel `every` suku, bawaannya sama dengan `span`.
   * Kalau yang ditanya lebih dari satu, `answer` berisi satu nilai untuk tiap `?` di `terms`.
   */
  z.strictObject({
    type: z.literal('sequence'),
    terms: z.array(text).min(3).max(16),
    answer: z.union([text, z.array(text).min(2).max(4)]),
    answerAt: at,
    rows: z.array(z.strictObject({ from: z.number().min(-0.5).multipleOf(0.5), span: z.int().min(1).max(4).default(1), every: z.int().min(1).max(4).optional(), labels: z.array(z.strictObject({ text, at })).min(1) })).max(5),
  }),
  /** Hitungan yang muncul baris demi baris. */
  z.strictObject({ type: z.literal('lines'), lines: z.array(z.strictObject({ text, note: text.optional(), at })).min(1).max(8) }),
  z.strictObject({
    type: z.literal('table'),
    head: z.array(text),
    rows: z.array(z.array(z.strictObject({ text, at, mark: at.optional(), image: cellImage.optional() }))).min(1),
  }),
  /** Panah jika–maka. */
  z.strictObject({ type: z.literal('chain'), nodes: z.array(z.strictObject({ text, at })).min(2).max(5) }),
  /** Himpunan bertingkat, dari yang paling luar ke paling dalam. */
  z.strictObject({ type: z.literal('sets'), sets: z.array(z.strictObject({ text, at })).min(2).max(4) }),
  /** Panel figural. Anak panah atau bentuk diputar sebesar `turn` derajat. */
  z.strictObject({
    type: z.literal('figures'),
    columns: z.int().min(2).max(6),
    cells: z.array(z.strictObject({ shape: z.enum(['arrow', 'triangle', 'square', 'circle', 'dots']), turn: z.int().default(0), count: z.int().min(1).max(9).default(1), filled: z.boolean().default(false), at, answer: z.boolean().default(false) })).min(2).max(12),
  }),
]);

const stepList = z
  .strictObject({
    visual,
    steps: z.array(z.strictObject({ title: text, detail: text.optional(), check: z.array(text).optional() })).min(1).max(8),
  })
  .superRefine(({ visual, steps }, ctx) => {
    for (const step of steps) for (const line of step.check ?? []) if (!checkArithmetic(line)) ctx.addIssue(`hitungan salah: ${line}`);
    const late = JSON.stringify(visual).match(/"(?:at|answerAt|mark)":(\d+)/g)?.some((m) => Number(m.split(':')[1]) > steps.length);
    if (late) ctx.addIssue('gambar menunggu langkah yang tidak ada');
    if (visual.type === 'sequence' && Array.isArray(visual.answer) && visual.terms.filter((t) => t === '?').length !== visual.answer.length) ctx.addIssue('banyak jawaban tidak sama dengan banyak tanda tanya');
  });
export type Steps = z.output<typeof stepList>;

export const questionSteps = z.intersection(z.object({ questionId: text, answer: letter, reviewedAt: z.iso.date() }), z.object({ visual: z.unknown(), steps: z.unknown() })).transform(({ questionId, answer, visual, steps }, ctx) => {
  const parsed = stepList.safeParse({ visual, steps });
  if (parsed.success) return { questionId, answer, steps: parsed.data };
  for (const issue of parsed.error.issues) ctx.addIssue(`${issue.path.join('.')} ${issue.message}`);
  return z.NEVER;
});

export const categoryContent = z
  .strictObject({
    summary: text,
    tips: z.array(z.strictObject({ when: text, do: text, example: text.optional() })).min(2),
    examples: z
      .array(
        z
          .strictObject({
            body: text,
            options: byLetter(text).optional(),
            answer: letter.optional(),
            weights: byLetter(z.int().min(1).max(5)).optional(),
            explanation: text.optional(),
            solution: stepList.optional(),
          })
          .refine((e) => !e.options || e.answer || e.weights, 'contoh berpilihan butuh answer atau weights')
          .refine((e) => e.explanation || e.solution, 'contoh butuh explanation atau solution'),
      )
      .min(1),
    explanation: text,
    traps: z.array(text).min(1),
    /** Materi per pokok bahasan. Tiap soal menunjuk satu topik lewat topik.json. */
    topics: z
      .array(z.strictObject({ id: z.string().regex(/^[a-z0-9-]+$/), group: text, title: text, body: text, tip: text }))
      .refine((topics) => new Set(topics.map((t) => t.id)).size === topics.length, 'id topik ganda')
      .optional(),
  });
export type CategoryContent = z.output<typeof categoryContent>;

export const extraExplanations = z.record(z.string(), z.strictObject({ pembahasan: text.optional(), cara_cepat: text.optional(), jebakan: text.optional() }));

/** Memeriksa hitungan seperti "10-5=5" atau "3/4*8=6". Hanya + - * / dan kurung. */
export function checkArithmetic(line: string): boolean {
  const sides = line.split('=');
  if (sides.length < 2) return false;
  const values = sides.map(evaluate);
  return values.every((v) => v !== null && Math.abs(v - values[0]!) < 1e-6);
}

function evaluate(source: string): number | null {
  const tokens = source.replace(/\s+/g, '').match(/\d+(?:\.\d+)?|[-+*/()]/g) ?? [];
  if (!tokens.length || tokens.join('') !== source.replace(/\s+/g, '')) return null;
  let i = 0;
  const atom = (): number => {
    const token = tokens[i++];
    if (token === '-') return -atom();
    if (token === '(') {
      const value = sum();
      return tokens[i++] === ')' ? value : NaN;
    }
    return Number(token);
  };
  const product = (): number => {
    let value = atom();
    while (tokens[i] === '*' || tokens[i] === '/') value = tokens[i++] === '*' ? value * atom() : value / atom();
    return value;
  };
  const sum = (): number => {
    let value = product();
    while (tokens[i] === '+' || tokens[i] === '-') value = tokens[i++] === '+' ? value + product() : value - product();
    return value;
  };
  const value = sum();
  return i === tokens.length && Number.isFinite(value) ? value : null;
}
