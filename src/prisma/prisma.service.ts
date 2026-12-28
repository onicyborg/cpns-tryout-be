import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { ENV, type Env } from '../config/env.js';
import { PrismaClient } from '../generated/prisma/client.js';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(@Inject(ENV) env: Env) {
    // Prisma mengirim jam UTC tanpa zona, jadi tanpa ini jamnya bergeser mengikuti zona server database.
    super({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 5000, options: '-c timezone=UTC' }) });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
