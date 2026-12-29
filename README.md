# cpns-tryout-be

API Jitu. NestJS 12, Prisma 7, PostgreSQL 18. Memakai PNPM dan Node 24.

```bash
pnpm install
cp .env.example .env   # lalu isi JWT_SECRET
createdb -h localhost -U postgres jitu
pnpm db:generate
pnpm db:migrate
pnpm dev
```

API berjalan di http://localhost:4000/api/v1. Pemeriksaan kesehatan: `/health` dan `/health/ready`.

## Perintah server

| Perintah | Fungsi |
|---|---|
| `pnpm content:import <folder cpns-bank>` | Impor soal. Aman diulang. Tambah `--check` untuk memeriksa saja, atau `--release` untuk menolak isi yang belum lengkap. Tanpa folder, dipakai `BANK_DIR` |
| `pnpm invite:set <kode> <batas>` | Mengaktifkan kode undangan. Kode lain dimatikan |
| `pnpm admin:create <email>` | Membuat admin, atau menjadikan akun yang ada sebagai admin |
| `pnpm user:delete <email>` | Menghapus akun beserta riwayatnya, atas permintaan pemiliknya |

Rilis ke VPS lewat branch `development`: [deploy/VPS.md](deploy/VPS.md).

Tanpa `RESEND_API_KEY`, email ditulis ke `storage/mail` sebagai berkas HTML dan tidak dikirim. Buka berkas terbaru di browser, lalu klik tombolnya.

## Pengujian

Butuh database `jitu_test`. Isinya dihapus setiap kali pengujian berjalan, dan pengujian menolak database yang namanya tidak berakhiran `_test`.

```bash
createdb -h localhost -U postgres jitu_test
pnpm test
pnpm test:load   # 100 orang bersamaan, target di SRS bagian 9
```

## Aturan database

- Semua tabel memakai `id` UUID v7 yang dibuat PostgreSQL lewat `uuidv7()`, jadi butuh PostgreSQL 18 ke atas.
- ID dari bank soal, misalnya `TIU-05144`, disimpan di kolom `code`.
- Indeks parsial dan CHECK ditulis langsung di berkas migrasi, karena tidak bisa dinyatakan di `schema.prisma`.
