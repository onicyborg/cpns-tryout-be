import { existsSync } from 'node:fs';
/** Pengujian menulis data, jadi hanya boleh memakai database berakhiran _test. */
export function loadTestEnv() {
    if (existsSync('.env.test'))
        process.loadEnvFile('.env.test');
    const name = new URL(process.env.DATABASE_URL ?? '').pathname;
    if (!name.endsWith('_test'))
        throw new Error(`Pengujian ditolak: database "${name}" tidak berakhiran _test`);
}
//# sourceMappingURL=test-env.js.map