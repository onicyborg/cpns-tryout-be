import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { InvitesService } from './admin/invites.service.js';
import { AppModule } from './app.module.js';
import { AuthService } from './auth/auth.service.js';
import { emailSchema } from './auth/auth.schemas.js';
import { hashPassword, randomToken } from './auth/crypto.js';
import { AppError } from './common/app-error.js';
import { ENV, type Env } from './config/env.js';
import { readBank } from './content/bank.js';
import { readBlueprint } from './content/blueprint.js';
import { importBank } from './content/import.js';
import { PrismaService } from './prisma/prisma.service.js';

const BLUEPRINT = 'blueprints/2026.json';
const USAGE = `Perintah:
  content:import [folder cpns-bank] [--check] [--release]
  admin:create <email>
  user:delete <email>
  invite:set <kode> <batas pemakaian>`;

const [command, ...rest] = process.argv.slice(2);
const args = rest.filter((a) => !a.startsWith('--'));
const flags = new Set(rest.filter((a) => a.startsWith('--')));

async function withApp<T>(run: (db: PrismaService, auth: AuthService, env: Env, invites: InvitesService) => Promise<T>) {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    return await run(app.get(PrismaService), app.get(AuthService), app.get<Env>(ENV), app.get(InvitesService));
  } finally {
    await app.close();
  }
}

const commands: Record<string, () => Promise<void>> = {
  'content:import': () =>
    withApp(async (db, _auth, env) => {
      const dir = args[0] ?? process.env.BANK_DIR;
      if (!dir) throw new Error(USAGE);
      const blueprint = readBlueprint(BLUEPRINT);
      const bank = readBank(dir, blueprint, { release: flags.has('--release') });
      if (flags.has('--check')) return console.log(`Bank aman: ${bank.questions.length} soal, ${bank.categories.length} kategori, ${bank.images.size} gambar. Tidak ada yang ditulis.`);
      console.log('Impor selesai:', await importBank(db, blueprint, bank, env.IMAGE_DIR));
    }),

  'admin:create': () =>
    withApp(async (db, auth) => {
      const { email } = emailSchema.parse({ email: args[0] });
      const existing = await db.user.findUnique({ where: { email } });
      if (existing) {
        await db.user.update({ where: { email }, data: { role: 'ADMIN' } });
        return console.log('Akun itu sekarang admin.');
      }
      const user = await db.user.create({ data: { email, name: 'Admin', role: 'ADMIN', passwordHash: await hashPassword(randomToken()) } });
      console.log(`Admin dibuat. Buka tautan ini dalam 60 menit untuk membuat kata sandi:\n${auth.link('kata-sandi-baru', await auth.issueToken(db, user.id, 'RESET'))}`);
    }),

  'user:delete': () =>
    withApp(async (db) => {
      const { email } = emailSchema.parse({ email: args[0] });
      const { count } = await db.user.deleteMany({ where: { email } });
      console.log(count ? 'Akun itu dan seluruh riwayatnya sudah dihapus.' : 'Akun dengan email itu tidak ada.');
    }),
  'invite:set': () =>
    withApp(async (_db, _auth, _env, invites) => {
      const code = args[0]?.trim().toUpperCase();
      const maxUses = Number(args[1]);
      if (!code || !Number.isInteger(maxUses) || maxUses < 1) throw new Error(USAGE);
      try {
        console.log('Kode aktif:', await invites.set(code, maxUses));
      } catch (e) {
        throw new Error((e instanceof AppError && e.fields?.maxUses) || String(e), { cause: e });
      }
    }),
};

try {
  const run = command ? commands[command] : undefined;
  if (!run) throw new Error(USAGE);
  await run();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
