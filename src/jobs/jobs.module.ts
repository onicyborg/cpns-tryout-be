import { Inject, Injectable, Logger, Module, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { AttemptsModule } from '../attempts/attempts.module.js';
import { TryoutsService } from '../attempts/tryouts.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Hanya diimpor main.ts, jadi perintah CLI dan pengujian tidak ikut menjalankannya. */
@Injectable()
export class JobsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(JobsService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(TryoutsService) private readonly tryouts: TryoutsService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.run(), MINUTE);
    void this.run();
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  private async run() {
    if (this.running) return;
    this.running = true;
    try {
      await this.tryouts.closeExpired();
      await this.db.rateLimit.deleteMany({ where: { windowStart: { lt: new Date(Date.now() - DAY) } } });
    } catch (e) {
      this.logger.error(e instanceof Error ? e.stack : String(e));
    } finally {
      this.running = false;
    }
  }
}

@Module({ imports: [AttemptsModule], providers: [JobsService] })
export class JobsModule {}
