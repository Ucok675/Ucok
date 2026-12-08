<?php
declare(strict_types=1);

// Fungsi bersama untuk receive.php dan send.php

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate');
header('X-Content-Type-Options: nosniff');

const COMMANDS = ['RECALIBRATE'];   // perintah yang boleh dikirim dari dashboard ke ESP32

function respond(int $status, array $body): void
{
    http_response_code($status);
    echo json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function config(): array
{
    static $cfg = null;
    if ($cfg === null) {
        $cfg = require __DIR__ . '/config.php';
        $placeholder = str_starts_with((string) $cfg['api_key'], 'GANTI') || str_starts_with((string) $cfg['dash_pass'], 'GANTI');
        if ($placeholder || strlen((string) $cfg['api_key']) < 16) {
            respond(500, ['ok' => false, 'error' => 'Isi dulu config.php (api_key minimal 16 karakter dan dash_pass).']);
        }
    }
    return $cfg;
}

function isValidDeviceId($deviceId): bool
{
    return is_string($deviceId)
        && trim($deviceId) !== ''
        && strlen(trim($deviceId)) <= 100
        && preg_match('/[\x00-\x1F\x7F]/', $deviceId) !== 1;
}

// ---------- Autentikasi ----------

// Untuk ESP32: header X-API-Key
function requireApiKey(): void
{
    $sent = (string) ($_SERVER['HTTP_X_API_KEY'] ?? '');
    if (!hash_equals((string) config()['api_key'], $sent)) {
        respond(401, ['ok' => false, 'error' => 'API key salah atau tidak ada.']);
    }
}

// Untuk dashboard (browser): HTTP Basic Auth
function requireDashboardLogin(): void
{
    $cfg = config();
    $user = $_SERVER['PHP_AUTH_USER'] ?? null;
    $pass = $_SERVER['PHP_AUTH_PW'] ?? null;

    if ($user === null) {   // beberapa server (PHP-FPM/CGI) tidak mengisi PHP_AUTH_*
        $h = (string) ($_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
        if (stripos($h, 'Basic ') === 0) {
            $decoded = base64_decode(substr($h, 6), true);
            if ($decoded !== false && str_contains($decoded, ':')) {
                [$user, $pass] = explode(':', $decoded, 2);
            }
        }
    }

    if ($user !== null && (hash_equals((string) $cfg['dash_user'], (string) $user) & hash_equals((string) $cfg['dash_pass'], (string) $pass))) {
        return;
    }
    header('WWW-Authenticate: Basic realm="Dashboard Stres", charset="UTF-8"');
    respond(401, ['ok' => false, 'error' => 'Login diperlukan.']);
}

// ---------- Penyimpanan (file JSON dengan kunci agar aman dari tulis bersamaan) ----------

// Data disimpan di data.php. Baris pertamanya adalah kode PHP yang langsung berhenti (exit), jadi jika
// ada yang membuka /data.php lewat browser, isinya tidak pernah ditampilkan.
const GUARD = "<?php http_response_code(403); exit; ?>\n";

/**
 * Membuka penyimpanan, menjalankan $fn($store), dan menyimpan perubahan jika $write = true.
 * $store = ['records' => [...], 'totals' => [device => jumlah], 'commands' => [device => [perintah, ...]]]
 */
function withStore(bool $write, callable $fn)
{
    $path = getenv('STRESS_DATA_FILE') ?: __DIR__ . '/data.php';
    $handle = fopen($path, 'c+');
    if ($handle === false) {
        respond(500, ['ok' => false, 'error' => 'Penyimpanan data tidak tersedia (cek izin tulis folder).']);
    }
    if (!flock($handle, $write ? LOCK_EX : LOCK_SH)) {
        fclose($handle);
        respond(500, ['ok' => false, 'error' => 'Penyimpanan sedang sibuk.']);
    }

    $raw = (string) stream_get_contents($handle);
    if (str_starts_with($raw, GUARD)) {
        $raw = substr($raw, strlen(GUARD));
    }
    $store = $raw === '' ? [] : json_decode($raw, true);
    if (!is_array($store)) {
        flock($handle, LOCK_UN);
        fclose($handle);
        respond(500, ['ok' => false, 'error' => 'Format data tersimpan tidak valid.']);
    }
    $store += ['records' => [], 'totals' => [], 'commands' => []];

    $result = $fn($store);

    if ($write) {
        $encoded = json_encode($store, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        rewind($handle);
        if ($encoded === false || !ftruncate($handle, 0) || fwrite($handle, GUARD . $encoded) === false || !fflush($handle)) {
            flock($handle, LOCK_UN);
            fclose($handle);
            respond(500, ['ok' => false, 'error' => 'Gagal menyimpan data.']);
        }
    }
    flock($handle, LOCK_UN);
    fclose($handle);
    return $result;
}
