import { Global, Inject, Injectable, Module } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../prisma/prisma.service.js';

export const settingsSchema = z.object({ openLicenseOnly: z.boolean() });
export type Settings = z.output<typeof settingsSchema>;
const KEY = 'content';

@Injectable()
export class SettingsService {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}

  async get(): Promise<Settings> {
    const row = await this.db.appSetting.findUnique({ where: { key: KEY } });
    return row ? settingsSchema.parse(row.value) : { openLicenseOnly: false };
  }

  async set(value: Settings) {
    await this.db.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
    return value;
  }
}

@Global()
@Module({ providers: [SettingsService], exports: [SettingsService] })
export class SettingsModule {}
