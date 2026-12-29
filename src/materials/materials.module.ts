import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { Controller, Get, Header, Inject, Module, Param, StreamableFile } from '@nestjs/common';
import { notFound } from '../attempts/attempts.service.js';
import { CurrentUser, type AuthUser } from '../auth/auth.guard.js';
import { ENV, type Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Controller('categories')
export class CategoriesController {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  @Get()
  async list() {
    const { config } = (await this.db.blueprint.findFirst({ where: { active: true } })) ?? {};
    const active = (config as { subtests: { categories: string[] }[] } | undefined)?.subtests.flatMap((s) => s.categories) ?? [];
    return this.db.category.findMany({ where: { code: { in: active } }, orderBy: [{ subtest: 'asc' }, { order: 'asc' }], select: { code: true, name: true, subtest: true } });
  }

  @Get(':code')
  async get(@CurrentUser() user: AuthUser, @Param('code') code: string) {
    if (!/^[a-z0-9-]+$/.test(code)) throw notFound();
    const category = await this.db.category.findUnique({ where: { code }, select: { id: true, code: true, name: true, subtest: true, content: true } });
    if (!category) throw notFound();
    const { id, ...rest } = category;
    const practice = await this.db.attempt.findFirst({ where: { userId: user.id, categoryId: id, kind: 'PRACTICE', status: 'ACTIVE' }, select: { id: true } });
    return { ...rest, activePractice: practice?.id ?? null };
  }
}

const SIGNATURES: [prefix: string, type: string][] = [
  ['89504e47', 'image/png'],
  ['ffd8ff', 'image/jpeg'],
  ['52494646', 'image/webp'],
];

@Controller('images')
export class ImagesController {
  constructor(@Inject(ENV) private readonly env: Env) {}

  /** Nama berkas adalah hash isinya, jadi aman disimpan browser selamanya. */
  @Get(':hash')
  @Header('Cache-Control', 'private, max-age=31536000, immutable')
  @Header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox")
  async get(@Param('hash') hash: string) {
    if (!/^[0-9a-f]{64}$/.test(hash)) throw notFound();
    const file = await open(join(this.env.IMAGE_DIR, hash)).catch(() => null);
    if (!file) throw notFound();
    const { buffer } = await file.read(Buffer.alloc(4), 0, 4, 0);
    const start = buffer.toString('hex');
    const type = SIGNATURES.find(([prefix]) => start.startsWith(prefix))?.[1] ?? 'image/svg+xml';
    return new StreamableFile(file.createReadStream({ start: 0 }), { type });
  }
}

@Module({ controllers: [CategoriesController, ImagesController] })
export class MaterialsModule {}
