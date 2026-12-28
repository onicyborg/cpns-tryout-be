import { expect, test } from 'vitest';
import { parseEnv } from '../src/config/env.js';

const ok = { APP_ORIGIN: 'http://localhost:3000', DATABASE_URL: 'postgresql://u:rahasia@localhost:5432/x' };

test('memberi nilai bawaan untuk port', () => expect(parseEnv(ok).PORT).toBe(4000));

test('menyebut pengaturan yang salah tanpa membocorkan nilainya', () => {
  expect(() => parseEnv({ ...ok, DATABASE_URL: undefined })).toThrow(/DATABASE_URL/);
  try {
    parseEnv({ ...ok, DATABASE_URL: 'mysql://u:rahasia@localhost/x' });
    expect.unreachable();
  } catch (e) {
    expect(String(e)).not.toContain('rahasia');
  }
});

test('menolak APP_ORIGIN yang bukan origin', () => {
  expect(() => parseEnv({ ...ok, APP_ORIGIN: 'http://localhost:3000/' })).toThrow(/APP_ORIGIN/);
  expect(() => parseEnv({ ...ok, APP_ORIGIN: 'bukan alamat' })).toThrow(/APP_ORIGIN/);
});
