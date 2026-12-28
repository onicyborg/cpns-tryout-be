import { Catch, HttpException, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { Response } from 'express';
import { AppError } from './app-error.js';

const GENERIC: Record<number, [code: string, message: string]> = {
  400: ['BAD_REQUEST', 'Permintaan tidak sesuai.'],
  401: ['UNAUTHENTICATED', 'Kamu perlu masuk dulu.'],
  403: ['FORBIDDEN', 'Kamu tidak punya akses ke bagian ini.'],
  404: ['NOT_FOUND', 'Yang kamu cari tidak ditemukan.'],
  413: ['PAYLOAD_TOO_LARGE', 'Data yang dikirim terlalu besar.'],
  503: ['UNAVAILABLE', 'Server sedang bermasalah. Coba lagi sebentar.'],
};

/** Bentuk galat tunggal: { error: { code, message } }. Rincian teknis hanya masuk log. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(ErrorFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return void res.end();

    if (exception instanceof AppError) {
      return void res.status(exception.getStatus()).json({ error: { code: exception.code, message: exception.message, fields: exception.fields } });
    }

    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    if (status >= 500) this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    const [code, message] = GENERIC[status] ??
      (status >= 500
        ? (['INTERNAL', 'Ada masalah di server. Coba lagi sebentar.'] as const)
        : (['REQUEST_FAILED', 'Permintaan tidak bisa diproses.'] as const));
    res.status(status).json({ error: { code, message } });
  }
}
