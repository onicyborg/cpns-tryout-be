import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../common/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';

const invalid = (fields: Record<string, string>) => new AppError(400, 'VALIDATION', 'Periksa lagi isianmu.', fields);

@Injectable()
export class InvitesService {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  active() {
    return this.db.inviteCode.findFirst({ where: { active: true }, select: { code: true, maxUses: true, usedCount: true } });
  }

  /** Mengaktifkan satu kode dan mematikan yang lain. Kode yang pernah dipakai melanjutkan hitungannya. */
  async set(code: string, maxUses: number) {
    await this.db.$transaction(async (tx) => {
      const [existing] = await tx.$queryRaw<{ used: number }[]>`SELECT used_count AS used FROM invite_codes WHERE code = ${code} FOR UPDATE`;
      if (existing && existing.used > maxUses) throw invalid({ maxUses: `Kode ini sudah dipakai ${existing.used} kali, jadi batasnya minimal ${existing.used}.` });
      await tx.inviteCode.updateMany({ where: { code: { not: code }, active: true }, data: { active: false } });
      await tx.inviteCode.upsert({ where: { code }, create: { code, maxUses }, update: { maxUses, active: true } });
    });
    return this.active();
  }
}
