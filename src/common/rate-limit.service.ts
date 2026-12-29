import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AppError } from './app-error.js';

export type Limit = { key: string; max: number; seconds: number };

/** Hitungan disimpan di database, jadi tetap berlaku setelah server dimulai ulang. */
@Injectable()
export class RateLimitService {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  /** Menambah hitungan dulu baru memeriksa, supaya permintaan bersamaan tidak lolos. */
  async hit(...limits: Limit[]) {
    for (const limit of limits) {
      const [row] = await this.db.$queryRaw<{ count: number }[]>`
        INSERT INTO rate_limits (key, window_start, count) VALUES (${limit.key}, ${windowStart(limit)}, 1)
        ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limits.count + 1 RETURNING count`;
      if (row!.count > limit.max) throw new AppError(429, 'RATE_LIMITED', 'Terlalu banyak percobaan. Tunggu sebentar, lalu coba lagi.');
    }
  }

  /** Mengembalikan jatah, misalnya setelah berhasil masuk. */
  async refund(...limits: Limit[]) {
    for (const limit of limits) {
      await this.db.rateLimit.updateMany({ where: { key: limit.key, windowStart: windowStart(limit), count: { gt: 0 } }, data: { count: { decrement: 1 } } });
    }
  }

  /** Menghapus hitungan, misalnya setelah kata sandi diatur ulang lewat email. */
  async clearPrefix(prefix: string) {
    await this.db.rateLimit.deleteMany({ where: { key: { startsWith: prefix } } });
  }
}

const windowStart = ({ seconds }: Limit) => new Date(Math.floor(Date.now() / 1000 / seconds) * seconds * 1000);
