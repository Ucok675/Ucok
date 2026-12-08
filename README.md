# Detektor Stres: ESP32 + MAX30102 + GSR → VPS (PHP)

Dibuat dengan gaya yang sama seperti contoh Anda (MicroPython di ESP32, PHP + JSON di VPS, dashboard HTML/JS biasa).

```
 MAX30102 (detak jantung) ─┐
                           ├─ ESP32 ── WiFi ──► VPS: receive.php ──► data.php (simpan)
 Sensor GSR ───────────────┘                         ▲
                                                     │ dashboard membaca tiap 3 detik
                                          Browser ◄──┘  (index.html + app.js)
```

## Isi paket

```
server/            ← UPLOAD KE VPS (satu folder, mis. /var/www/html/iot/stress/)
├── index.html, app.js, styles.js, styles.css   dashboard
├── receive.php    ESP32 kirim data (POST) / dashboard baca data (GET)
├── send.php       dashboard kirim perintah "kalibrasi ulang" ke ESP32
├── lib.php        fungsi bersama (login, penyimpanan)
├── config.php     ← WAJIB DIISI: API key & password dashboard
└── .htaccess      pengaman untuk Apache
esp32/             ← UPLOAD KE ESP32 (lewat Thonny)
├── esp32.py       program utama (simpan di ESP32 dengan nama main.py)
├── max30102.py    driver sensor detak jantung
└── hrv.py         algoritma detak, HRV, dan skor stres
```

**Beda dengan contoh Anda:** endpoint ini memakai **API key** (ESP32) dan **login** (dashboard). Alasannya, data detak jantung Anda berada di IP publik; tanpa kunci, siapa pun yang tahu alamatnya bisa membaca atau mengirim data palsu.

---

## Langkah 1: Rakit dan tes sensor di meja

| Komponen | Pin sensor | Pin ESP32 |
|---|---|---|
| MAX30102 | VIN | 3V3 |
| | GND | GND |
| | SDA | GPIO21 |
| | SCL | GPIO22 |
| GSR | VCC | 3V3 |
| | GND | GND |
| | SIG/OUT | GPIO34 |

- Pakai **3V3** untuk modul GSR agar output tidak lebih dari 3,3 V di pin ADC.
- Elektroda GSR di telunjuk dan jari tengah; MAX30102 di jari manis tangan yang sama. Jari harus **diam**.

Di **Thonny** (pilih interpreter *MicroPython (ESP32)*), buka file `esp32/esp32.py` dan isi dulu:

```python
WIFI_SSID = "nama wifi 2.4 GHz"
WIFI_PASSWORD = "password wifi"
```

Upload `max30102.py`, `hrv.py`, lalu jalankan `esp32.py` (tombol Run). Lihat jendela *Shell*, tiap detik tercetak satu baris:

```
IR=80043 jari=True BPM=68 HRV=22 GSR=1999 amp=1052 stres=- (kalibrasi 55%)
```

Cek:
- Muncul **"MAX30102 tidak terdeteksi"** → kabel SDA/SCL salah, atau sensornya bukan MAX30102.
- Tempelkan jari: `IR=` harus naik **di atas 50000** dan `jari=True`. Setelah ±10 detik `BPM=` muncul di kisaran 55-100.
- `amp=` adalah kekuatan denyut. Normal **150-3000**. Jika di bawah 80 terus, naikkan arus LED: di `max30102.py` ubah `setup(self, led_current=0x3C)` menjadi `0x5F`. Jika `IR=` mentok di 262143, turunkan ke `0x20`.
- **Arah GSR:** genggam elektroda erat atau tahan napas lalu perhatikan `GSR=`. Jika nilainya **naik**, biarkan `GSR_HIGHER_MEANS_STRESS = True`. Jika **turun**, ubah ke `False`.

## Langkah 2: Pasang "gudang" di VPS

Ini sama seperti contoh Anda: VPS sudah menjalankan web server dengan PHP, jadi cukup menaruh file.

**a. Buat API key** (jalankan di mana saja, hasilnya dicatat):
```bash
openssl rand -hex 24
```

**b. Isi `server/config.php`:**
```php
'api_key'   => 'hasil openssl tadi',
'dash_user' => 'admin',
'dash_pass' => 'password-yang-kuat',
```
Server menolak bekerja selama nilai `GANTI...` masih ada (ini sengaja, agar tidak lupa).

**c. Upload isi folder `server/`** ke VPS, misalnya ke `/var/www/html/iot/stress/` (dengan WinSCP, Cyberduck, atau `scp -r server/* user@IP_VPS:/var/www/html/iot/stress/`).

**d. Beri izin tulis** agar PHP bisa membuat file data:
```bash
sudo chown -R www-data:www-data /var/www/html/iot/stress
```
(`www-data` untuk Apache/Nginx di Ubuntu/Debian; di CentOS biasanya `apache` atau `nginx`.)

**e. Cek:** buka `http://IP_VPS/iot/stress/` di browser. Dashboard muncul dan meminta login. Setelah login, statusnya "MENUNGGU PERANGKAT". Itu normal.

> **Pengguna Nginx:** file `.htaccess` tidak dibaca Nginx. Tidak masalah: data disimpan di `data.php` yang baris pertamanya menghentikan PHP, jadi isinya tidak pernah tampil di browser. Pastikan saja Nginx Anda meneruskan `.php` ke PHP-FPM seperti contoh Anda.

## Langkah 3: Sambungkan ESP32 ke VPS

Di `esp32.py` isi dua baris ini:
```python
URL = "http://IP_VPS/iot/stress/receive.php"
API_KEY = "hasil openssl yang SAMA dengan config.php"
```
Lalu simpan ke ESP32 supaya jalan otomatis saat dinyalakan, di Thonny: *File → Save as → MicroPython device* dengan nama **`main.py`** (bersama `max30102.py` dan `hrv.py`).

Tiap 10 detik Shell mencetak `HTTP Status: ...`:

| Angka | Artinya | Perbaikan |
|---|---|---|
| **201** | Sukses | - |
| **401** | API key tidak cocok | Samakan `API_KEY` di `esp32.py` dan `config.php` |
| **500** | `config.php` belum diisi / izin tulis | Ulangi langkah 2b dan 2d |
| **422** | Data ditolak server | Kirim isi Shell ke saya |
| tulisan "Gagal mengirim" | Tidak tersambung | Cek WiFi (hanya 2,4 GHz), `URL`, dan firewall VPS |

## Langkah 4: Pakai

1. Nyalakan ESP32, tempelkan jari. Buka dashboard.
2. **Kalibrasi 60 detik:** duduk tenang. ESP32 merekam kondisi "normal" Anda sebagai pembanding. Dashboard menampilkan progres.
3. Setelah itu **skor stres 0-100** muncul. Artinya: *seberapa jauh kondisi Anda sekarang dari kondisi rileks Anda tadi*, bukan angka mutlak.
4. Tombol **Kalibrasi ulang** di dashboard menyuruh ESP32 menghitung baseline lagi (diterima paling lambat ±10 detik).

## Cara skor dihitung

```
stres = 100 × (0.5·GSR + 0.3·detak + 0.2·HRV)
```
- **GSR:** kenaikan dibanding baseline (+25% = maksimal)
- **Detak jantung:** kenaikan BPM (+20 BPM = maksimal)
- **HRV (RMSSD):** penurunan (turun 50% = maksimal)
- Level: di bawah 33 rendah, 33-66 sedang, di atas 66 tinggi. Skor dihaluskan agar tidak melompat-lompat.

Angka-angka ini ada di `hrv.py` (`StressScorer.score`); ubah setelah Anda punya data sendiri.

## Keamanan

- **API key dikirim lewat HTTP biasa** (seperti contoh Anda), jadi bisa disadap oleh orang di jaringan yang sama. Jika VPS punya domain dengan HTTPS, ganti `URL` menjadi `https://...` (MicroPython mendukungnya).
- Login dashboard memakai Basic Auth; pakai HTTPS agar password tidak terkirim polos.
- Perintah yang diterima ESP32 dibatasi daftar (hanya `RECALIBRATE`).

## Batasan

- Ini alat **edukasi/hobi, bukan alat medis**. Skor adalah estimasi relatif terhadap baseline Anda, bukan diagnosis.
- Algoritma detak jantung divalidasi dengan **sinyal buatan** (akurasi BPM ±2%, HRV mendekati nilai asli), belum dengan sensor dan jari asli. Hasil nyata dipengaruhi gerakan, tekanan jari, dan kulit. Jika BPM terbaca kacau, cek `amp=` dan arus LED (Langkah 1).
- HRV butuh ±12 detik detak stabil sebelum muncul; setiap jari bergerak atau dilepas, perhitungan diulang.
- Data disimpan 3000 pembacaan terakhir (±8 jam); ubah `max_records` di `config.php`.
