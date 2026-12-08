<?php
// ==================================================
// PENGATURAN: WAJIB DIISI SEBELUM DIPAKAI
// ==================================================
// File ini dijalankan (bukan ditampilkan) oleh PHP, jadi isinya tidak bocor ke pengunjung.

return [
    // Kunci untuk ESP32. Buat dengan: openssl rand -hex 24   (minimal 16 karakter)
    // Harus SAMA dengan API_KEY di esp32.py
    'api_key'   => 'GANTI_API_KEY_ACAK_PANJANG',

    // Login untuk membuka dashboard (browser akan menampilkan kotak login)
    'dash_user' => 'admin',
    'dash_pass' => 'GANTI_PASSWORD_DASHBOARD',

    // Jumlah pembacaan yang disimpan (data terlama dihapus otomatis).
    // 3000 pembacaan = ±8 jam jika ESP32 mengirim tiap 10 detik.
    'max_records' => 3000,
];
