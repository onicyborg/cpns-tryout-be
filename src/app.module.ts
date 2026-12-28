import { Module } from '@nestjs/common';
import { AdminModule } from './admin/admin.module.js';
import { AttemptsModule } from './attempts/attempts.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ConfigModule } from './config/config.module.js';
import { HealthController } from './health/health.controller.js';
import { MaterialsModule } from './materials/materials.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { SettingsModule } from './settings/settings.service.js';

@Module({ imports: [ConfigModule, PrismaModule, SettingsModule, AuthModule, AttemptsModule, MaterialsModule, AdminModule], controllers: [HealthController] })
export class AppModule {}
