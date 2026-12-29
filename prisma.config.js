import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';
if (!process.env.DATABASE_URL && existsSync('.env'))
    process.loadEnvFile('.env');
export default defineConfig({
    schema: 'prisma/schema.prisma',
    migrations: { path: 'prisma/migrations' },
    // Kosong saat membangun image: `prisma generate` tidak butuh database.
    datasource: { url: process.env.DATABASE_URL ?? '' },
});
//# sourceMappingURL=prisma.config.js.map