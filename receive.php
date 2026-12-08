<?php
declare(strict_types=1);

require __DIR__ . '/lib.php';

// Mengembalikan angka jika valid dan berada dalam rentang, selain itu null
function numberIn($value, float $min, float $max): ?float
{
    return (is_int($value) || is_float($value)) && is_finite((float) $value) && $value >= $min && $value <= $max
        ? (float) $value
        : null;
}

$method = $_SERVER['REQUEST_METHOD'] ?? '';
if ($method !== 'GET' && $method !== 'POST') {
    header('Allow: GET, POST');
    respond(405, ['ok' => false, 'error' => 'Gunakan POST (ESP32 mengirim data) atau GET (dashboard membaca).']);
}

// ======================================================
// POST: ESP32 mengirim data. Balasan berisi perintah dari dashboard (jika ada).
// ======================================================
if ($method === 'POST') {
    requireApiKey();

    $payload = file_get_contents('php://input', false, null, 0, 4097);
    if (!is_string($payload) || strlen($payload) > 4096) {
        respond(413, ['ok' => false, 'error' => 'Ukuran payload terlalu besar.']);
    }
    $input = json_decode($payload, true);
    if (!is_array($input)) {
        respond(400, ['ok' => false, 'error' => 'Body harus berupa JSON yang valid.']);
    }
    if (!isValidDeviceId($input['device_id'] ?? null)) {
        respond(400, ['ok' => false, 'error' => 'device_id wajib berupa teks yang valid.']);
    }
    $deviceId = trim($input['device_id']);

    $bpm = numberIn($input['bpm'] ?? null, 0, 250);
    $gsr = numberIn($input['gsr'] ?? null, 0, 65535);
    $stress = numberIn($input['stress'] ?? null, 0, 100);
    $level = $input['level'] ?? null;
    $rmssd = $input['rmssd'] ?? null;
    $rmssd = $rmssd === null ? null : numberIn($rmssd, 0, 5000);
    $progress = numberIn($input['progress'] ?? 100, 0, 100);

    if ($bpm === null || $gsr === null || $stress === null || $progress === null
        || !in_array($level, [0, 1, 2], true)
        || !is_bool($input['finger'] ?? null) || !is_bool($input['calibrating'] ?? null)
        || (array_key_exists('rmssd', $input) && $input['rmssd'] !== null && $rmssd === null)) {
        respond(422, ['ok' => false, 'error' => 'Nilai bpm/gsr/stress/level/finger/calibrating tidak valid.']);
    }

    $record = [
        'device_id'   => $deviceId,
        'bpm'         => round($bpm, 1),
        'rmssd'       => $rmssd === null ? null : round($rmssd, 1),
        'gsr'         => round($gsr, 1),
        'stress'      => round($stress, 1),
        'level'       => $level,
        'finger'      => $input['finger'],
        'calibrating' => $input['calibrating'],
        'progress'    => (int) $progress,
        'received_at' => gmdate('c'),
    ];

    $max = max(100, (int) config()['max_records']);
    $command = withStore(true, function (array &$store) use ($record, $deviceId, $max) {
        $store['records'][] = $record;
        if (count($store['records']) > $max) {
            $store['records'] = array_slice($store['records'], -$max);
        }
        $store['totals'][$deviceId] = (int) ($store['totals'][$deviceId] ?? 0) + 1;

        $queue = $store['commands'][$deviceId] ?? [];
        $next = $queue ? array_shift($queue) : null;     // satu perintah per kiriman
        $store['commands'][$deviceId] = $queue;
        return $next;
    });

    respond(201, ['ok' => true, 'command' => $command]);
}

// ======================================================
// GET: dashboard membaca data (perlu login)
// ======================================================
requireDashboardLogin();

$deviceId = null;
if (array_key_exists('device_id', $_GET)) {
    if (!isValidDeviceId($_GET['device_id'])) {
        respond(400, ['ok' => false, 'error' => 'device_id tidak valid.']);
    }
    $deviceId = trim($_GET['device_id']);
}
$limit = filter_var($_GET['limit'] ?? '60', FILTER_VALIDATE_INT);
$limit = $limit === false ? 60 : max(1, min(500, $limit));

$result = withStore(false, function (array &$store) use ($deviceId, $limit) {
    $records = [];
    if ($deviceId !== null) {
        $own = array_values(array_filter(
            $store['records'],
            static fn ($r): bool => is_array($r) && ($r['device_id'] ?? null) === $deviceId
        ));
        $records = array_slice($own, -$limit);
    }
    return [
        'devices' => array_map('strval', array_keys($store['totals'])),
        'total'   => $deviceId === null ? 0 : (int) ($store['totals'][$deviceId] ?? 0),
        'data'    => $records,
    ];
});

respond(200, [
    'ok'          => true,
    'device_id'   => $deviceId,
    'server_time' => gmdate('c'),
    'devices'     => $result['devices'],
    'total'       => $result['total'],
    'data'        => $result['data'],
]);
