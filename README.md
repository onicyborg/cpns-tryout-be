# cpns-tryout-be

API Jitu. NestJS 12, Prisma 7, PostgreSQL 18. Memakai PNPM dan Node 24.

```bash
pnpm install
cp .env.example .env
createdb -h localhost -U postgres jitu
pnpm db:generate
pnpm db:migrate
pnpm dev
```

API berjalan di http://localhost:4000/api/v1. Pemeriksaan kesehatan: `/health` dan `/health/ready`.

## Pengujian

Butuh database `jitu_test`. Isinya dihapus setiap kali pengujian berjalan, dan pengujian menolak database yang namanya tidak berakhiran `_test`.

```bash
createdb -h localhost -U postgres jitu_test
pnpm test
```

## Aturan database

- Semua tabel memakai `id` UUID v7 yang dibuat PostgreSQL lewat `uuidv7()`, jadi butuh PostgreSQL 18 ke atas.
- ID dari bank soal, misalnya `TIU-05144`, disimpan di kolom `code`.
- Indeks parsial dan CHECK ditulis langsung di berkas migrasi, karena tidak bisa dinyatakan di `schema.prisma`.
