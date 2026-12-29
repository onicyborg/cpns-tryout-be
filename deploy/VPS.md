# Rilis Jitu di VPS

Caranya sama dengan ScamTracker. Setiap PR dan push ke `main` hanya diperiksa. Push ke `development` diperiksa, image-nya diterbitkan ke GHCR, lalu digest-nya dikirim ke VPS lewat SSH. VPS tidak membangun apa pun dan tidak menyimpan kode sumber.

## Menyiapkan VPS, sekali saja

1. Salin isi folder `deploy` ini ke `/opt/jitu`, dimiliki root, lalu `chmod +x /opt/jitu/*.sh`.
2. Salin folder bank soal ke `/opt/jitu/cpns-bank`. Folder ini tidak ada di GitHub.
3. Buat satu kunci SSH khusus untuk tiap repo. Pasang kunci publiknya di `/root/.ssh/authorized_keys`, masing-masing satu baris:
   ```
   restrict,command="/opt/jitu/receive-release.sh api" ssh-ed25519 ... cpns-tryout-be
   restrict,command="/opt/jitu/receive-release.sh web" ssh-ed25519 ... cpns-tryout-fe
   ```
   Kunci itu hanya bisa mengirim rilis, tidak bisa membuka terminal.
4. Salin `nginx.conf` ke `/etc/nginx/sites-available/jitu`, aktifkan, jalankan `nginx -t`, lalu reload. Sesuaikan `listen` dan `set_real_ip_from` kalau VPS-nya tidak di belakang proxy penyedia.

PostgreSQL memakai yang sudah ada di VPS, lewat jaringan Docker `scamtracker-db` dengan nama `scamtracker-postgres`. Database `jitu` dibuat otomatis oleh migrasi pertama, terpisah dari database ScamTracker.

## Menyiapkan GitHub, sekali saja

Buat environment `development` di kedua repo, lalu isi:

| Nama | Jenis | Repo | Isi |
|---|---|---|---|
| `VPS_HOST`, `VPS_PORT` | Variable | Keduanya | Alamat dan port SSH |
| `VPS_SSH_KEY` | Secret | Keduanya | Kunci privat milik repo itu |
| `VPS_KNOWN_HOSTS` | Secret | Keduanya | Hasil `ssh-keyscan -p PORT HOST`, setelah sidik jarinya dicocokkan |
| `VPS_ENV` | Secret | Backend | Isi `vps.env.example` yang sudah dilengkapi |

## Merilis

Semua perubahan masuk ke `main`. Branch `development` hanya menerima merge dari `main`:

```bash
gh pr create --base development --head main --title "Rilis" --body ""
```

Setelah PR itu di-merge, rilisnya berjalan.

Rilis pertama menunggu image dari kedua repo. Setelah itu tiap repo bisa dirilis sendiri. Setiap rilis membuat cadangan database, menjalankan migrasi, lalu memeriksa web dan API. Kalau tidak sehat, image sebelumnya dihidupkan lagi. Databasenya tidak ikut dikembalikan, jadi migrasi harus tetap cocok dengan versi sebelumnya.

Setelah rilis pertama, isi soal dan kode undangan. Admin dibuat setelah akunnya terdaftar lewat web:

```bash
cd /opt/jitu
./compose.sh exec api node dist/cli.js content:import --release
./compose.sh exec api node dist/cli.js invite:set KODE-KAMU 25
./compose.sh exec api node dist/cli.js admin:create email@kamu
```

Setelah impor berhasil, kosongkan isi `/opt/jitu/cpns-bank`. Web hanya memakai database dan volume gambar. Setelah isi bank soal berubah, salin ulang isinya, ulangi `content:import`, lalu kosongkan lagi. Kalau isi folder `deploy` berubah, salin ulang juga ke `/opt/jitu`, karena rilis tidak memperbaruinya.

## Cadangan

- Pasang cadangan harian lewat `crontab -e`:
  ```
  15 19 * * * /opt/jitu/backup.sh >> /opt/jitu/cadangan.log 2>&1
  ```
- `backup.sh` menyimpan ke `/opt/jitu/cadangan` selama 14 hari. Salin juga ke tempat lain, karena ikut hilang kalau VPS-nya rusak.
- `uji-cadangan.sh` memulihkan cadangan terbaru ke database sementara dan membandingkan jumlah barisnya. Jalankan sebelum web dibuka.
- Gambar soal tidak dicadangkan, karena bisa dibuat ulang dengan `content:import`.
