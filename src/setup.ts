import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { ErrorFilter } from './common/error.filter.js';

/** Dipakai oleh main.ts dan pengujian, supaya keduanya berperilaku sama. */
export function setupApp(app: INestApplication) {
  app.setGlobalPrefix('api/v1', { exclude: ['health', 'health/ready'] });
  app.use(helmet(), cookieParser(), (_req: Request, res: Response, next: NextFunction) => {
    // Jawaban berisi data pribadi, jadi tidak boleh tersimpan di komputer yang dipakai bersama. Gambar soal menimpanya sendiri.
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.useGlobalFilters(new ErrorFilter());
  app.enableShutdownHooks();
}
