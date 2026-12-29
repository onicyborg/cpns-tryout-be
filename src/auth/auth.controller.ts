import { Body, Controller, Get, HttpCode, Inject, Patch, Post, Req, Res } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import type { z } from 'zod';
import { AppError } from '../common/app-error.js';
import { ZodPipe } from '../common/zod.pipe.js';
import { ENV, type Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ACCESS_COOKIE, ClientIp, CurrentUser, Public, REFRESH_COOKIE, type AuthUser } from './auth.guard.js';
import * as s from './auth.schemas.js';
import { AuthService, REFRESH_DAYS, type Tokens } from './auth.service.js';

export const ACCESS_MINUTES = 15;

@Public()
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post('register')
  @HttpCode(202)
  register(@Body(new ZodPipe(s.registerSchema)) body: s.RegisterInput, @ClientIp() ip: string) {
    return this.auth.register(body, ip);
  }

  @Post('verify-email')
  @HttpCode(204)
  verify(@Body(new ZodPipe(s.tokenSchema)) body: z.output<typeof s.tokenSchema>) {
    return this.auth.verifyEmail(body.token);
  }

  @Post('resend-verification')
  @HttpCode(202)
  resend(@Body(new ZodPipe(s.emailSchema)) body: z.output<typeof s.emailSchema>, @ClientIp() ip: string) {
    return this.auth.resendVerification(body.email, ip);
  }

  @Post('login')
  @HttpCode(204)
  async login(@Body(new ZodPipe(s.loginSchema)) body: z.output<typeof s.loginSchema>, @ClientIp() ip: string, @Res({ passthrough: true }) res: Response) {
    this.setCookies(res, await this.auth.login(body.email, body.password, ip));
  }

  @Post('refresh')
  @HttpCode(204)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = refreshCookie(req);
    const tokens = token ? await this.auth.refresh(token) : null;
    if (!tokens) {
      this.clearCookies(res);
      throw new AppError(401, 'UNAUTHENTICATED', 'Kamu perlu masuk dulu.');
    }
    this.setCookies(res, tokens);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = refreshCookie(req);
    if (token) await this.auth.logout(token);
    this.clearCookies(res);
  }

  @Post('forgot-password')
  @HttpCode(202)
  forgot(@Body(new ZodPipe(s.emailSchema)) body: z.output<typeof s.emailSchema>, @ClientIp() ip: string) {
    return this.auth.forgotPassword(body.email, ip);
  }

  @Post('reset-password')
  @HttpCode(204)
  reset(@Body(new ZodPipe(s.resetSchema)) body: z.output<typeof s.resetSchema>) {
    return this.auth.resetPassword(body.token, body.password);
  }

  private cookie(path: string): CookieOptions {
    return { httpOnly: true, sameSite: 'lax', secure: this.env.APP_ORIGIN.startsWith('https:'), path };
  }

  private setCookies(res: Response, { access, refresh }: Tokens) {
    res.cookie(ACCESS_COOKIE, access, { ...this.cookie('/'), maxAge: ACCESS_MINUTES * 60_000 });
    res.cookie(REFRESH_COOKIE, refresh, { ...this.cookie('/api/v1/auth'), maxAge: REFRESH_DAYS * 86_400_000 });
  }

  private clearCookies(res: Response) {
    res.clearCookie(ACCESS_COOKIE, this.cookie('/'));
    res.clearCookie(REFRESH_COOKIE, this.cookie('/api/v1/auth'));
  }
}

const refreshCookie = (req: Request) => {
  const value = (req.cookies as Record<string, unknown>)[REFRESH_COOKIE];
  return typeof value === 'string' ? value : null;
};

@Controller('me')
export class MeController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(PrismaService) private readonly db: PrismaService,
  ) {}

  @Get()
  me(@CurrentUser() { id, name, email, role }: AuthUser) {
    return { id, name, email, role };
  }

  @Patch()
  async rename(@CurrentUser() user: AuthUser, @Body(new ZodPipe(s.profileSchema)) body: z.output<typeof s.profileSchema>) {
    return this.db.user.update({ where: { id: user.id }, data: { name: body.name }, select: { id: true, name: true, email: true, role: true } });
  }

  @Post('password')
  @HttpCode(204)
  password(@CurrentUser() user: AuthUser, @Body(new ZodPipe(s.changePasswordSchema)) body: z.output<typeof s.changePasswordSchema>) {
    return this.auth.changePassword(user, body.currentPassword, body.newPassword);
  }
}
