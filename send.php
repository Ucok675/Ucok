<?php
declare(strict_types=1);

require __DIR__ . '/lib.php';

// Dashboard mengantrekan perintah untuk ESP32. ESP32 menerimanya lewat balasan receive.php
// pada pengiriman data berikutnya.

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    respond(405, ['ok' => false, 'error' => 'Gunakan POST.']);
}

requireDashboardLogin();

$raw = file_get_contents('php://input', false, null, 0, 2049);
$input = is_string($raw) && strlen($raw) <= 2048 ? json_decode($raw, true) : null;
if (!is_array($input)) {
    respond(400, ['ok' => false, 'error' => 'Body harus berupa JSON yang valid.']);
}

$deviceId = $input['device_id'] ?? null;
$message = $input['message'] ?? null;
if (!isValidDeviceId($deviceId)) {
    respond(400, ['ok' => false, 'error' => 'device_id wajib berupa teks yang valid.']);
}
$deviceId = trim($deviceId);
if (!is_string($message) || !in_array($message, COMMANDS, true)) {
    respond(400, ['ok' => false, 'error' => 'Perintah tidak dikenal. Yang tersedia: ' . implode(', ', COMMANDS)]);
}

$status = withStore(true, function (array &$store) use ($deviceId, $message) {
    if (!array_key_exists($deviceId, $store['totals'])) {
        return 404;
    }
    $queue = $store['commands'][$deviceId] ?? [];
    if (in_array($message, $queue, true)) {
        return 200;                      // sudah ada di antrean
    }
    if (count($queue) >= 10) {
        return 429;
    }
    $queue[] = $message;
    $store['commands'][$deviceId] = $queue;
    return 201;
});

if ($status === 404) {
    respond(404, ['ok' => false, 'error' => 'device_id belum pernah mengirim data.']);
}
if ($status === 429) {
    respond(429, ['ok' => false, 'error' => 'Antrean perangkat penuh.']);
}
respond($status, [
    'ok'        => true,
    'device_id' => $deviceId,
    'message'   => $status === 200 ? 'Perintah sudah menunggu di antrean.' : 'Perintah masuk antrean untuk ESP32.',
]);
