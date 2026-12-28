import { HttpException } from '@nestjs/common';

/** Galat yang boleh dilihat pemakai, dengan kode dari SRS bagian 6.4. */
export class AppError extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
    /** Pesan per isian, hanya untuk kode VALIDATION. */
    readonly fields?: Record<string, string>,
  ) {
    super(message, status);
  }
}
