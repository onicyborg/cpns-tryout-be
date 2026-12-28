import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { ENV, type Env } from './config/env.js';
import { JobsModule } from './jobs/jobs.module.js';
import { setupApp } from './setup.js';

@Module({ imports: [AppModule, JobsModule] })
class ServerModule {}

const app = await NestFactory.create(ServerModule);
setupApp(app);
await app.listen(app.get<Env>(ENV).PORT);
