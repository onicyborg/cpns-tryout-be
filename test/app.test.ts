import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { setupApp } from '../src/setup.js';

let app: INestApplication;
beforeAll(async () => {
  app = (await Test.createTestingModule({ imports: [AppModule] }).compile()).createNestApplication({ logger: false });
  setupApp(app);
  await app.init();
});
afterAll(() => app.close());

test('sehat dan terhubung ke database', async () => {
  await request(app.getHttpServer()).get('/health').expect(200, { status: 'ok' });
  await request(app.getHttpServer()).get('/health/ready').expect(200, { status: 'ok' });
});

test('database mati menjawab 503 tanpa rincian teknis', async () => {
  const spy = vi.spyOn(app.get(PrismaService), '$queryRaw').mockRejectedValueOnce(new Error('ECONNREFUSED 5432'));
  const res = await request(app.getHttpServer()).get('/health/ready').expect(503);
  expect(res.body.error.code).toBe('UNAVAILABLE');
  expect(res.text).not.toContain('ECONNREFUSED');
  spy.mockRestore();
});

test('galat memakai bentuk { error: { code, message } }', async () => {
  const missing = await request(app.getHttpServer()).get('/api/v1/tidak-ada').expect(404);
  expect(missing.body).toEqual({ error: { code: 'NOT_FOUND', message: 'Yang kamu cari tidak ditemukan.' } });
  const broken = await request(app.getHttpServer()).post('/api/v1/x').type('json').send('{').expect(400);
  expect(broken.body.error.code).toBe('BAD_REQUEST');
});
