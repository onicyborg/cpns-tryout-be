import { existsSync } from 'node:fs';
import { z } from 'zod';

const optional = z.string().optional().transform((v) => v || undefined);

const schema = z
  .object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  APP_ORIGIN: z.url().refine((v) => URL.canParse(v) && new URL(v).origin === v, 'harus berupa origin tanpa garis miring di akhir'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  JWT_SECRET: z.string().min(32),
  IMAGE_DIR: z.string().default('storage/images'),
  EMAIL_FROM: z.string().default('Jitu <jitu@localhost>'),
  /** Tanpa kunci ini, email ditulis ke MAIL_DIR dan tidak dikirim. */
  RESEND_API_KEY: optional,
  MAIL_DIR: z.string().default('storage/mail'),
})
  .refine((e) => e.NODE_ENV !== 'production' || e.RESEND_API_KEY, { path: ['RESEND_API_KEY'], message: 'wajib di production' })
  .refine((e) => e.NODE_ENV !== 'production' || e.APP_ORIGIN.startsWith('https://'), { path: ['APP_ORIGIN'], message: 'wajib https di production' });

export type Env = z.infer<typeof schema>;
export const ENV = Symbol('ENV');

export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const result = schema.safeParse(source);
  if (result.success) return result.data;
  // Hanya nama dan sebabnya; nilai pengaturan bisa berisi rahasia.
  const problems = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  throw new Error(`Pengaturan tidak lengkap atau salah:\n${problems.join('\n')}`);
}

export function loadEnv(): Env {
  if (process.env.NODE_ENV !== 'production' && existsSync('.env')) process.loadEnvFile('.env');
  return parseEnv(process.env);
}
