import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AppError } from '../common/app-error.js';
import { RateLimitService, type Limit } from '../common/rate-limit.service.js';
import { ENV, type Env } from '../config/env.js';
import { Prisma, type EmailTokenKind, type User } from '../generated/prisma/client.js';
import { MailService } from '../mail/mail.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthUser } from './auth.guard.js';
import type { RegisterInput } from './auth.schemas.js';
import { checkPassword, hashPassword, hashToken, nextToken, randomToken } from './crypto.js';

const HOUR = 3600;
export const REFRESH_DAYS = 30;
const GRACE_MS = 10_000;
const refreshExpiry = () => new Date(Date.now() + REFRESH_DAYS * 24 * HOUR * 1000);

const loginKey = (email: string) => `login:email:${hashToken(email)}`;
/** Pemilik email yang belum terbukti bisa saja bukan pendaftarnya, jadi nama buatan pendaftar tidak ikut dikirim. */
const greeting = (user: User) => (user.emailVerifiedAt ? `Halo ${user.name},` : 'Halo,');

const liveToken = (token: string, kind: EmailTokenKind) => ({ tokenHash: hashToken(token), kind, usedAt: null, expiresAt: { gt: new Date() }, user: { disabledAt: null } });
const tokenExpired = () => new AppError(400, 'TOKEN_EXPIRED', 'Tautan ini sudah kedaluwarsa atau sudah dipakai.');

export type Tokens = { access: string; refresh: string };
type Db = Prisma.TransactionClient;

const LINK_FACTS: [string, string][] = [['Berlaku selama', '60 menit'], ['Bisa dipakai', '1 kali']];

@Injectable()
export class AuthService {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(MailService) private readonly mail: MailService,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async register({ name, email, password, inviteCode }: RegisterInput, ip: string) {
    await this.limits.hit({ key: `register:ip:${ip}`, max: 5, seconds: HOUR });
    const invite = { code: inviteCode, active: true, usedCount: { lt: this.db.inviteCode.fields.maxUses } };
    const invalid = () => new AppError(400, 'INVITE_INVALID', 'Kode ini salah atau kuotanya sudah habis. Minta kode baru ke pemberinya.');
    if (!(await this.db.inviteCode.findFirst({ where: invite }))) throw invalid();

    const passwordHash = await hashPassword(password);
    try {
      if (await this.db.user.findUnique({ where: { email }, select: { id: true } })) return this.notifyExisting(email);
      const { user, token } = await this.db.$transaction(async (tx) => {
        const user = await tx.user.create({ data: { name, email, passwordHash } });
        // Syarat kuota diperiksa oleh UPDATE yang sama, jadi kode terakhir tidak bisa dipakai dua kali.
        const { count } = await tx.inviteCode.updateMany({ where: invite, data: { usedCount: { increment: 1 } } });
        if (!count) throw invalid();
        return { user, token: await this.issueToken(tx, user.id, 'VERIFY') };
      });
      this.sendVerification(user, token);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return this.notifyExisting(email);
      throw e;
    }
  }

  async resendVerification(email: string, ip: string) {
    await this.limitEmail('verify', email, ip);
    this.mail.defer('Kirim ulang verifikasi', async () => {
      const user = await this.db.user.findFirst({ where: { email, emailVerifiedAt: null, disabledAt: null } });
      if (user) this.sendVerification(user, await this.issueToken(this.db, user.id, 'VERIFY'));
    });
  }

  async verifyEmail(token: string) {
    await this.db.$transaction(async (tx) => {
      const userId = await this.useToken(tx, token, 'VERIFY');
      await tx.user.updateMany({ where: { id: userId, emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } });
    });
  }

  async login(email: string, password: string, ip: string): Promise<Tokens> {
    const limits: Limit[] = [
      // Batas ketat per alamat, supaya orang lain tidak bisa mengunci akun hanya dengan tahu emailnya.
      { key: `${loginKey(email)}:${ip}`, max: 5, seconds: 900 },
      { key: loginKey(email), max: 20, seconds: 900 },
      { key: `login:ip:${ip}`, max: 30, seconds: 900 },
    ];
    await this.limits.hit(...limits);
    const user = await this.db.user.findUnique({ where: { email } });
    if (!(await checkPassword(user?.passwordHash, password)) || !user) throw new AppError(401, 'INVALID_CREDENTIALS', 'Email atau kata sandi tidak cocok. Periksa lagi, atau atur ulang kata sandimu.');
    // Hanya percobaan gagal yang dihitung.
    await this.limits.refund(...limits);
    if (user.disabledAt) throw new AppError(403, 'ACCOUNT_DISABLED', 'Akun ini dimatikan. Hubungi orang yang memberimu kode undangan.');
    if (!user.emailVerifiedAt) throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'Emailmu belum diverifikasi.');

    const refresh = randomToken();
    const session = await this.db.session.create({ data: { userId: user.id, refreshHash: hashToken(refresh), expiresAt: refreshExpiry() } });
    return { access: await this.accessToken(user, session.id), refresh };
  }

  async refresh(token: string): Promise<Tokens | null> {
    const current = hashToken(token);
    const next = nextToken(token, this.env.JWT_SECRET);
    const now = new Date();
    const alive = { revokedAt: null, expiresAt: { gt: now }, user: { disabledAt: null } };
    await this.db.session.updateMany({
      where: { refreshHash: current, ...alive },
      data: { refreshHash: hashToken(next), previousHash: current, rotatedAt: now, expiresAt: refreshExpiry() },
    });
    const session = await this.db.session.findFirst({ where: { previousHash: current, ...alive }, include: { user: true } });
    if (!session) return null;
    if (now.getTime() - session.rotatedAt!.getTime() > GRACE_MS) {
      // Token lama dipakai ulang: anggap dicuri.
      await this.db.session.update({ where: { id: session.id }, data: { revokedAt: now } });
      return null;
    }
    return { access: await this.accessToken(session.user, session.id), refresh: next };
  }

  async logout(refresh: string) {
    const hash = hashToken(refresh);
    await this.db.session.updateMany({ where: { OR: [{ refreshHash: hash }, { previousHash: hash }], revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async forgotPassword(email: string, ip: string) {
    await this.limitEmail('reset', email, ip);
    this.mail.defer('Atur ulang kata sandi', async () => {
      const user = await this.db.user.findFirst({ where: { email, disabledAt: null } });
      if (!user) return;
      const token = await this.issueToken(this.db, user.id, 'RESET');
      this.mail.send({
        to: user.email,
        subject: 'Atur ulang kata sandi Jitu',
        preview: 'Buat kata sandi baru lewat tautan yang berlaku 60 menit.',
        title: 'Buat kata sandi baru',
        paragraphs: [greeting(user), 'Ada permintaan untuk mengganti kata sandi akunmu. Tekan tombol di bawah untuk membuat yang baru.'],
        action: { label: 'Buat kata sandi baru', url: this.link('kata-sandi-baru', token) },
        facts: LINK_FACTS,
        list: { title: 'Setelah kata sandi diganti', items: [['Perangkat', 'Semua perangkat yang sedang masuk akan keluar. Masuk lagi dengan kata sandi baru.'], ['Hasil latihan', 'Riwayat dan nilaimu tetap tersimpan.']] },
        note: 'Kalau kamu tidak memintanya, abaikan email ini. Kata sandimu tidak berubah.',
      });
    });
  }

  async resetPassword(token: string, password: string) {
    // Diperiksa sebelum hashing yang berat, supaya token asal tidak bisa menghabiskan CPU server.
    if (!(await this.db.emailToken.findFirst({ where: liveToken(token, 'RESET'), select: { id: true } }))) throw tokenExpired();
    const passwordHash = await hashPassword(password);
    const email = await this.db.$transaction(async (tx) => {
      const userId = await this.useToken(tx, token, 'RESET');
      const user = await tx.user.update({ where: { id: userId }, data: { passwordHash } });
      // Tautan ini sampai lewat emailnya, jadi sekaligus membuktikan email itu miliknya.
      await tx.user.updateMany({ where: { id: userId, emailVerifiedAt: null }, data: { emailVerifiedAt: new Date() } });
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
      return user.email;
    });
    // Orang yang terkunci karena lupa kata sandi harus bisa langsung masuk dengan yang baru.
    await this.limits.clearPrefix(loginKey(email));
  }

  async changePassword(user: AuthUser, currentPassword: string, newPassword: string) {
    const limit = { key: `password:${user.id}`, max: 5, seconds: 900 };
    await this.limits.hit(limit);
    const { passwordHash } = await this.db.user.findUniqueOrThrow({ where: { id: user.id }, select: { passwordHash: true } });
    if (!(await checkPassword(passwordHash, currentPassword))) throw new AppError(400, 'VALIDATION', 'Periksa lagi isianmu.', { currentPassword: 'Kata sandi sekarang salah.' });
    const next = await hashPassword(newPassword);
    await this.db.$transaction([
      this.db.user.update({ where: { id: user.id }, data: { passwordHash: next } }),
      this.db.session.updateMany({ where: { userId: user.id, id: { not: user.sessionId }, revokedAt: null }, data: { revokedAt: new Date() } }),
      this.db.emailToken.updateMany({ where: { userId: user.id, kind: 'RESET', usedAt: null }, data: { usedAt: new Date() } }),
    ]);
    await this.limits.refund(limit);
  }

  /** Tautan baru membatalkan tautan lama dengan jenis yang sama. */
  async issueToken(db: Db, userId: string, kind: EmailTokenKind) {
    const token = randomToken();
    await db.emailToken.updateMany({ where: { userId, kind, usedAt: null }, data: { usedAt: new Date() } });
    await db.emailToken.create({ data: { userId, kind, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + HOUR * 1000) } });
    return token;
  }

  /** Token ditaruh setelah tanda #, jadi tidak ikut terkirim ke server dan tidak masuk log. */
  link(page: 'verifikasi' | 'kata-sandi-baru', token: string) {
    return `${this.env.APP_ORIGIN}/${page}#${token}`;
  }

  private async useToken(tx: Db, token: string, kind: EmailTokenKind) {
    const { count } = await tx.emailToken.updateMany({ where: liveToken(token, kind), data: { usedAt: new Date() } });
    if (!count) throw tokenExpired();
    return (await tx.emailToken.findFirstOrThrow({ where: { tokenHash: hashToken(token), kind }, select: { userId: true } })).userId;
  }

  private accessToken(user: Pick<User, 'id' | 'role'>, sid: string) {
    return this.jwt.signAsync({ sub: user.id, role: user.role, sid });
  }

  private limitEmail(kind: string, email: string, ip: string) {
    const key = `${kind}:${hashToken(email)}`;
    return this.limits.hit({ key: `email:ip:${ip}`, max: 20, seconds: HOUR }, { key: `${key}:1m`, max: 1, seconds: 60 }, { key: `${key}:1h`, max: 5, seconds: HOUR });
  }

  private sendVerification(user: User, token: string) {
    this.mail.send({
      to: user.email,
      subject: 'Verifikasi email Jitu',
      preview: 'Tinggal satu langkah lagi sebelum kamu mulai latihan.',
      title: 'Verifikasi emailmu',
      paragraphs: [greeting(user), 'Akunmu sudah dibuat. Tinggal satu langkah lagi: pastikan alamat email ini memang milikmu.'],
      action: { label: 'Verifikasi email', url: this.link('verifikasi', token) },
      facts: LINK_FACTS,
      list: { title: 'Yang bisa kamu pakai setelah ini', items: [['Tryout', 'Latihan SKD penuh atau per subtes, dengan waktu yang berjalan seperti saat ujian.'], ['Pembahasan', 'Alasan di balik jawaban tiap soal, lengkap dengan langkah pengerjaan untuk TIU.'], ['Materi', 'Ringkasan dan latihan per kategori untuk TWK, TIU, dan TKP.']] },
      note: 'Kalau kamu tidak mendaftar di Jitu, abaikan email ini.',
    });
  }

  private notifyExisting(email: string) {
    this.mail.send({
      to: email,
      subject: 'Kamu sudah punya akun Jitu',
      preview: 'Emailmu sudah terdaftar, jadi kamu tinggal masuk.',
      title: 'Kamu sudah punya akun',
      paragraphs: ['Ada yang mencoba mendaftar memakai email ini, padahal akunnya sudah ada.', 'Kalau itu kamu, langsung masuk saja. Kalau lupa kata sandinya, pilih "Lupa kata sandi" di halaman masuk.'],
      action: { label: 'Masuk ke Jitu', url: `${this.env.APP_ORIGIN}/masuk` },
      note: 'Kalau bukan kamu, abaikan email ini. Akunmu tidak berubah.',
    });
  }
}
