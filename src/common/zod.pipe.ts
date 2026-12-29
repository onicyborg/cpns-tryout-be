import type { PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { AppError } from './app-error.js';

/** PostgreSQL menolak karakter nol, jadi isian yang memuatnya ditolak sebelum sampai ke sana. */
const hasNull = (value: unknown): boolean =>
  typeof value === 'string' ? value.includes('\0') : typeof value === 'object' && value !== null && Object.values(value).some(hasNull);

export class ZodPipe<T extends z.ZodType> implements PipeTransform<unknown, z.output<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.output<T> {
    const result = this.schema.safeParse(value);
    if (result.success && !hasNull(result.data)) return result.data;
    const fields: Record<string, string> = {};
    for (const i of result.error?.issues ?? []) fields[i.path.join('.')] ??= i.message;
    throw new AppError(400, 'VALIDATION', 'Periksa lagi isianmu.', fields);
  }
}

const invalidId = () => new AppError(404, 'NOT_FOUND', 'Yang kamu cari tidak ditemukan.');

/** ID di alamat. Yang bentuknya salah dijawab 404, sama dengan yang tidak ada. */
export class IdPipe implements PipeTransform<string, string> {
  transform(value: string) {
    if (!z.uuid().safeParse(value).success) throw invalidId();
    return value;
  }
}

export const page = z.coerce.number().int().min(1).max(10_000).default(1);
