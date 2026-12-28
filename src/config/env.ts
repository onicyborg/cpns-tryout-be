import { existsSync } from 'node:fs';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  APP_ORIGIN: z.url().refine((v) => URL.canParse(v) && new URL(v).origin === v, 'harus berupa origin tanpa garis miring di akhir'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
});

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
