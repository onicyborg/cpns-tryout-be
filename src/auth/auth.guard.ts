import { isIPv6 } from 'node:net';
import { createParamDecorator, Inject, Injectable, SetMetadata, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { AppError } from '../common/app-error.js';
import { ENV, type Env } from '../config/env.js';
import type { Role } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';

export type AuthUser = { id: string; name: string; email: string; role: Role; sessionId: string };
type AuthRequest = Request & { user?: AuthUser };

const PUBLIC = 'public';
const ROLE = 'role';
export const ACCESS_COOKIE = 'jitu_access';
export const REFRESH_COOKIE = 'jitu_refresh';

/** Semua alamat wajib masuk, kecuali yang ditandai Public. */
export const Public = () => SetMetadata(PUBLIC, true);
export const AdminOnly = () => SetMetadata(ROLE, 'ADMIN' satisfies Role);
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AuthRequest>().user!);
/** Satu pelanggan IPv6 memegang satu blok /64 penuh, jadi seluruh blok dihitung sebagai satu alamat. */
export function ipKey(ip: string) {
  if (!isIPv6(ip) || ip.includes('.')) return ip;
  const [head, tail] = ip.split('::').map((part) => part.split(':').filter(Boolean));
  const zeros = Array<string>(tail ? 8 - head!.length - tail.length : 0).fill('0');
  return `${[...head!, ...zeros, ...(tail ?? [])].slice(0, 4).join(':')}::/64`;
}

/** x-real-ip ditulis Nginx. Backend tidak boleh bisa dicapai langsung dari internet. */
const clientIp = (req: Request) => ipKey(req.get('x-real-ip') ?? req.socket.remoteAddress ?? 'tidak-diketahui');
export const ClientIp = createParamDecorator((_: unknown, ctx: ExecutionContext) => clientIp(ctx.switchToHttp().getRequest<Request>()));

const LIMIT = 300;
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class AuthGuard implements CanActivate {
  private minute = 0;
  private readonly counts = new Map<string, number>();

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(JwtService) private readonly jwt: JwtService,
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AuthRequest>();
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (!SAFE.has(req.method) && req.get('origin') !== this.env.APP_ORIGIN) throw new AppError(403, 'BAD_ORIGIN', 'Permintaan ditolak.');
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) {
      this.limit(clientIp(req));
      return true;
    }

    const user = await this.authenticate((req.cookies as Record<string, unknown>)[ACCESS_COOKIE]);
    if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Kamu perlu masuk dulu.');
    this.limit(user.id);
    const role = this.reflector.getAllAndOverride<Role>(ROLE, targets);
    if (role && user.role !== role) throw new AppError(403, 'FORBIDDEN', 'Kamu tidak punya akses ke bagian ini.');
    req.user = user;
    return true;
  }

  private async authenticate(token: unknown): Promise<AuthUser | null> {
    if (typeof token !== 'string') return null;
    const payload = await this.jwt.verifyAsync<{ sid: string }>(token).catch(() => null);
    if (!payload) return null;
    // Diperiksa setiap kali, jadi keluar dan penonaktifan akun langsung berlaku.
    const session = await this.db.session.findFirst({
      where: { id: payload.sid, revokedAt: null, expiresAt: { gt: new Date() }, user: { disabledAt: null } },
      select: { id: true, user: { select: { id: true, name: true, email: true, role: true } } },
    });
    return session && { ...session.user, sessionId: session.id };
  }

  private limit(key: string) {
    const minute = Math.floor(Date.now() / 60_000);
    if (minute !== this.minute) {
      this.minute = minute;
      this.counts.clear();
    }
    const count = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, count);
    if (count > LIMIT) throw new AppError(429, 'RATE_LIMITED', 'Terlalu banyak permintaan. Tunggu sebentar, lalu coba lagi.');
  }
}
