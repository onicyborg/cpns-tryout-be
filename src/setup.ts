import type { INestApplication } from '@nestjs/common';
import helmet from 'helmet';
import { ErrorFilter } from './common/error.filter.js';

/** Dipakai oleh main.ts dan pengujian, supaya keduanya berperilaku sama. */
export function setupApp(app: INestApplication) {
  app.setGlobalPrefix('api/v1', { exclude: ['health', 'health/ready'] });
  app.use(helmet());
  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
}
