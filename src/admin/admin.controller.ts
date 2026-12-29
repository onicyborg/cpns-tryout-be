import { Body, Controller, Get, Inject, Param, Patch, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { notFound } from '../attempts/attempts.service.js';
import { CATEGORY, toReview } from '../attempts/review.js';
import { AdminOnly, CurrentUser, type AuthUser } from '../auth/auth.guard.js';
import { AppError } from '../common/app-error.js';
import { IdPipe, page, ZodPipe } from '../common/zod.pipe.js';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { settingsSchema, SettingsService, type Settings } from '../settings/settings.service.js';
import { InvitesService } from './invites.service.js';

const PAGE = 20;
/** Prisma meneruskan %, _, dan \ ke LIKE sebagai tanda khusus, padahal di sini teks biasa. */
const containing = (q: string) => ({ contains: q.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' }) as const;
const q = z.string().trim().max(100).default('');
const usersSchema = z.object({ q, page });
const userSchema = z.object({ disabled: z.boolean() });
const inviteSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{4,30}$/, 'Pakai 4 sampai 30 huruf, angka, atau tanda hubung.'),
  maxUses: z.coerce.number({ error: 'Isi dengan angka.' }).int('Isi dengan bilangan bulat.').min(1, 'Minimal 1.').max(10_000, 'Maksimal 10.000.'),
});
const questionsSchema = z.object({ q, category: z.string().max(60).optional(), disabled: z.stringbool().optional(), page });
const questionSchema = z.discriminatedUnion('disabled', [
  z.object({ disabled: z.literal(true), reason: z.string().trim().min(1, 'Tulis alasannya.').max(300, 'Maksimal 300 huruf.') }),
  z.object({ disabled: z.literal(false) }),
]);

@AdminOnly()
@Controller('admin')
export class AdminController {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(InvitesService) private readonly invites: InvitesService,
    @Inject(SettingsService) private readonly settings: SettingsService,
  ) {}

  @Get('users')
  async users(@Query(new ZodPipe(usersSchema)) { q, page }: z.output<typeof usersSchema>) {
    const contains = containing(q);
    const where: Prisma.UserWhereInput = q ? { OR: [{ name: contains }, { email: contains }] } : {};
    const [total, rows] = await Promise.all([
      this.db.user.count({ where }),
      this.db.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * PAGE,
        take: PAGE,
        select: { id: true, name: true, email: true, role: true, emailVerifiedAt: true, disabledAt: true, sessions: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } } },
      }),
    ]);
    return { total, items: rows.map(({ sessions, ...user }) => ({ ...user, lastLoginAt: sessions[0]?.createdAt ?? null })) };
  }

  @Patch('users/:id')
  async updateUser(@CurrentUser() admin: AuthUser, @Param('id', IdPipe) id: string, @Body(new ZodPipe(userSchema)) { disabled }: z.output<typeof userSchema>) {
    if (id === admin.id) throw new AppError(409, 'OWN_ACCOUNT', 'Kamu tidak bisa mematikan akunmu sendiri.');
    const { count } = await this.db.user.updateMany({ where: { id }, data: { disabledAt: disabled ? new Date() : null } });
    if (!count) throw notFound();
    // Setelah diaktifkan lagi, pemakai harus masuk ulang.
    if (disabled) await this.db.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    return { id, disabled };
  }

  @Get('invite-code')
  async invite() {
    return { invite: await this.invites.active() };
  }

  @Put('invite-code')
  async setInvite(@Body(new ZodPipe(inviteSchema)) { code, maxUses }: z.output<typeof inviteSchema>) {
    return { invite: await this.invites.set(code, maxUses) };
  }

  @Get('questions')
  async questions(@Query(new ZodPipe(questionsSchema)) { q, category, disabled, page }: z.output<typeof questionsSchema>) {
    const contains = containing(q);
    const where: Prisma.QuestionWhereInput = {
      eligible: true,
      ...(category && { category: { code: category } }),
      ...(disabled !== undefined && { disabledAt: disabled ? { not: null } : null }),
      ...(q && { OR: [{ code: contains }, { currentRevision: { body: contains } }] }),
    };
    const [total, rows] = await Promise.all([
      this.db.question.count({ where }),
      this.db.question.findMany({
        where,
        orderBy: { code: 'asc' },
        skip: (page - 1) * PAGE,
        take: PAGE,
        select: { id: true, code: true, disabledAt: true, openLicense: true, category: { select: { name: true } }, currentRevision: { select: { body: true } } },
      }),
    ]);
    return { total, items: rows.map(({ category, currentRevision, ...row }) => ({ ...row, category: category.name, body: currentRevision?.body.slice(0, 160) ?? '' })) };
  }

  @Get('questions/:id')
  async question(@Param('id', IdPipe) id: string) {
    const row = await this.db.question.findUnique({ where: { id }, include: { category: CATEGORY, currentRevision: true } });
    if (!row?.currentRevision) throw notFound();
    const { disabledAt, disabledReason, openLicense } = row;
    return { id, disabledAt, disabledReason, openLicense, ...toReview(row, row.currentRevision) };
  }

  @Patch('questions/:id')
  async updateQuestion(@Param('id', IdPipe) id: string, @Body(new ZodPipe(questionSchema)) body: z.output<typeof questionSchema>) {
    const data = body.disabled ? { disabledAt: new Date(), disabledReason: body.reason } : { disabledAt: null, disabledReason: null };
    const { count } = await this.db.question.updateMany({ where: { id }, data });
    if (!count) throw notFound();
    return { id, disabled: body.disabled };
  }

  @Get('settings')
  async getSettings() {
    const usable = { eligible: true, disabledAt: null };
    const [settings, total, open] = await Promise.all([this.settings.get(), this.db.question.count({ where: usable }), this.db.question.count({ where: { ...usable, openLicense: true } })]);
    return { ...settings, total, openLicense: open };
  }

  @Patch('settings')
  setSettings(@Body(new ZodPipe(settingsSchema)) body: Settings) {
    return this.settings.set(body);
  }
}
