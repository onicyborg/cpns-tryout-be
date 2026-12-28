# Memasang Jitu di VPS

Butuh Docker dengan plugin compose, Nginx, certbot, dan domain yang sudah diarahkan ke VPS.

## Pertama kali

Letakkan ketiga folder bersebelahan. Jangan ubah nama kedua folder kode, karena `compose.yaml` mencarinya.

```
/opt/jitu/cpns-tryout-be
/opt/jitu/cpns-tryout-fe
/opt/jitu/cpns-bank
```

1. Isi pengaturan:
   ```bash
   cd /opt/jitu/cpns-tryout-be/deploy
   cp .env.example .env && chmod 600 .env
   nano .env
   ```
   Isi `DB_PASSWORD` dengan hasil `openssl rand -hex 32`. Karakter lain bisa merusak alamat database.
2. Bangun dan nyalakan: `./deploy.sh`
3. Isi soal, kode undangan, dan admin. Perintah admin dijalankan setelah akunnya terdaftar lewat web:
   ```bash
   docker compose exec api node dist/cli.js content:import --release
   docker compose exec api node dist/cli.js invite:set KODE-KAMU 25
   docker compose exec api node dist/cli.js admin:create email@kamu
   ```
   `--release` menolak impor selama masih ada pembahasan kosong atau soal TIU tanpa langkah.
4. Salin `nginx.conf` ke `/etc/nginx/sites-available/jitu`, ganti domainnya, aktifkan, lalu jalankan `certbot --nginx`.
5. Pasang cadangan harian lewat `crontab -e`:
   ```
   15 19 * * * /opt/jitu/cpns-tryout-be/deploy/backup.sh >> /opt/jitu/cadangan.log 2>&1
   ```

## Memperbarui

Ambil kode terbaru di kedua folder, lalu `./deploy.sh`. Skrip itu membuat cadangan, menjalankan migrasi, dan kembali ke versi sebelumnya kalau yang baru tidak sehat. Yang dikembalikan hanya aplikasinya, bukan database, jadi migrasi harus tetap cocok dengan versi sebelumnya.

Setelah isi bank soal berubah, salin ulang `cpns-bank` dan ulangi `content:import`.

## Cadangan

- `backup.sh` menyimpan ke `deploy/cadangan` selama 14 hari. Salin juga ke tempat lain, karena cadangan di VPS yang sama ikut hilang kalau VPS-nya rusak.
- `uji-cadangan.sh` memulihkan cadangan terbaru ke database sementara dan membandingkan jumlah barisnya. Jalankan sebelum web dibuka.
- Gambar soal tidak dicadangkan, karena bisa dibuat ulang dengan `content:import`.
