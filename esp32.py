import network
import urequests
import time
import gc

from machine import I2C, Pin, ADC
from max30102 import MAX30102
from hrv import BeatDetector, StressScorer

# ==================================================
# KONFIGURASI PERANGKAT
# ==================================================

DEVICE_ID = "STRESS-01"

WIFI_SSID = "YOUR_SSID"
WIFI_PASSWORD = "YOUR_PASS"

# Alamat endpoint di VPS (folder tempat Anda upload file server)
URL = "http://IP_VPS/iot/stress/receive.php"

# Kunci rahasia: harus SAMA dengan 'api_key' di config.php pada server
API_KEY = "GANTI_DENGAN_API_KEY_DARI_CONFIG_PHP"

# Interval pengiriman data (detik)
SEND_INTERVAL = 10

# Timeout koneksi Wi-Fi (detik)
WIFI_TIMEOUT = 20

# Nilai ADC GSR naik saat berkeringat/stres? Cek di Serial Monitor.
# True = naik saat stres (kebanyakan modul). False = turun saat stres.
GSR_HIGHER_MEANS_STRESS = True

# Nilai IR di bawah ini = jari tidak menempel
FINGER_THRESHOLD = 50000

# Lama kalibrasi baseline (detik data valid, jari menempel & rileks)
BASELINE_SECONDS = 60

SAMPLE_RATE = 100  # sampel/detik dari MAX30102 (jangan diubah tanpa mengubah max30102.py)


# ==================================================
# INISIALISASI SENSOR
# ==================================================

# ESP32: SCL = GPIO22, SDA = GPIO21
i2c = I2C(0, scl=Pin(22), sda=Pin(21), freq=400000)
sensor = MAX30102(i2c)

# GSR di GPIO34 (ADC1, aman dipakai bersama Wi-Fi)
gsr_adc = ADC(Pin(34))
gsr_adc.atten(ADC.ATTN_11DB)


def read_gsr():
    # 0..4095
    return gsr_adc.read_u16() >> 4


# ==================================================
# KONEKSI WI-FI
# ==================================================

def connect_wifi():
    wlan = network.WLAN(network.STA_IF)
    wlan.active(True)

    if wlan.isconnected():
        print("Wi-Fi sudah terhubung!")
        print("IP Address:", wlan.ifconfig()[0])
        return wlan

    print("Menghubungkan ke Wi-Fi:", WIFI_SSID)

    try:
        wlan.connect(WIFI_SSID, WIFI_PASSWORD)
    except Exception as e:
        print("Gagal memulai koneksi Wi-Fi:", e)
        return wlan

    start = time.time()

    while not wlan.isconnected():
        if time.time() - start >= WIFI_TIMEOUT:
            print("Gagal terhubung ke Wi-Fi!")
            return wlan

        print("Menunggu koneksi...")
        time.sleep(1)

    print("Wi-Fi berhasil terhubung!")
    print("IP Address:", wlan.ifconfig()[0])

    return wlan


# ==================================================
# MENGIRIM DATA KE SERVER
# Balasan server dapat berisi perintah dari dashboard (mis. "RECALIBRATE")
# ==================================================

def send_data(data):
    response = None

    try:
        response = urequests.post(
            URL,
            json=data,
            headers={
                "Content-Type": "application/json",
                "X-API-Key": API_KEY
            }
        )

        print("HTTP Status:", response.status_code)

        if response.status_code == 401:
            print("API_KEY salah! Samakan dengan config.php di server.")
            return None

        if not (200 <= response.status_code < 300):
            print("Response:", response.text)
            return None

        return response.json().get("command")

    except Exception as e:
        print("Gagal mengirim data:", e)
        return None

    finally:
        if response is not None:
            try:
                response.close()
            except Exception:
                pass


# ==================================================
# PROGRAM UTAMA
# ==================================================

print("================================")
print("ESP32 DETEKTOR STRES")
print("Device ID:", DEVICE_ID)
print("Sensor: MAX30102 + GSR")
print("================================")

try:
    sensor.setup()
except OSError:
    print("MAX30102 tidak terdeteksi! Cek kabel SDA (GPIO21) dan SCL (GPIO22).")
    raise

wlan = connect_wifi()

detector = BeatDetector(SAMPLE_RATE)
scorer = StressScorer(BASELINE_SECONDS, GSR_HIGHER_MEANS_STRESS)

finger = False
bpm = 0.0
rmssd = None
gsr_ema = None        # GSR yang sudah dihaluskan
stress_ema = None     # skor stres yang sudah dihaluskan
level = 0
gsr_sum = 0
gsr_count = 0
last_ir = 0
finger_time = 0       # kapan jari mulai menempel

last_tick = time.ticks_ms()
last_send = time.ticks_ms()

print("Tempelkan jari di sensor. Kalibrasi", BASELINE_SECONDS, "detik: duduk tenang & rileks.")

while True:
    try:
        # ------------------------------------------
        # 1. Baca sampel IR dari sensor & deteksi detak
        # ------------------------------------------

        samples, overflow = sensor.read_ir()

        if overflow:
            detector.gap()

        for ir in samples:
            last_ir = ir
            if ir > FINGER_THRESHOLD:
                if not finger:
                    finger = True
                    finger_time = time.ticks_ms()
                    detector.reset()
                detector.update(ir)
            elif finger:
                finger = False
                detector.reset()

        # ------------------------------------------
        # 2. Baca GSR (dirata-rata tiap detik)
        # ------------------------------------------

        gsr_sum += read_gsr()
        gsr_count += 1

        now = time.ticks_ms()

        # ------------------------------------------
        # 3. Tiap 1 detik: hitung nilai terbaru
        # ------------------------------------------

        if time.ticks_diff(now, last_tick) >= 1000:
            last_tick = now

            gsr = gsr_sum / gsr_count if gsr_count else 0
            gsr_sum = 0
            gsr_count = 0
            gsr_ema = gsr if gsr_ema is None else (0.8 * gsr_ema + 0.2 * gsr)

            # nilai dipakai setelah jari menempel 8 detik (menghindari artefak saat jari baru ditempel)
            if finger and detector.bpm > 0 and time.ticks_diff(now, finger_time) > 8000:
                bpm = detector.bpm
                rmssd = detector.rmssd()

                if scorer.calibrating:
                    scorer.add(bpm, rmssd, gsr_ema)
                    if not scorer.calibrating:
                        print("Kalibrasi selesai. Baseline: GSR=%.0f BPM=%.0f" % (scorer.bg, scorer.bb))
                else:
                    s, level = scorer.score(bpm, rmssd, gsr_ema)
                    stress_ema = s if stress_ema is None else (0.7 * stress_ema + 0.3 * s)
                    level = 0 if stress_ema < 33 else (1 if stress_ema < 66 else 2)
            else:
                bpm = 0.0
                rmssd = None
                stress_ema = None

            print("IR=%d jari=%s BPM=%.0f HRV=%s GSR=%.0f amp=%.0f stres=%s %s" % (
                last_ir,
                finger,
                bpm,
                ("%.0f" % rmssd) if rmssd is not None else "-",
                gsr_ema,
                detector.amp,
                ("%.0f" % stress_ema) if stress_ema is not None else "-",
                "(kalibrasi %d%%)" % scorer.progress() if scorer.calibrating else ""
            ))

        # ------------------------------------------
        # 4. Tiap SEND_INTERVAL detik: kirim ke server
        # ------------------------------------------

        if time.ticks_diff(now, last_send) >= SEND_INTERVAL * 1000:
            last_send = now

            if not wlan.isconnected():
                print("Wi-Fi terputus. Mencoba menghubungkan kembali...")
                wlan = connect_wifi()

            if wlan.isconnected():
                data = {
                    "device_id": DEVICE_ID,
                    "bpm": round(bpm, 1),
                    "rmssd": round(rmssd, 1) if rmssd is not None else None,
                    "gsr": round(gsr_ema if gsr_ema is not None else 0, 1),
                    "stress": round(stress_ema if stress_ema is not None else 0, 1),
                    "level": level,
                    "finger": finger,
                    "calibrating": scorer.calibrating,
                    "progress": scorer.progress()
                }

                command = send_data(data)
                print("Data terkirim:", data)

                # Mengirim data memakan waktu: sampel yang terlewat dibuang
                # agar interval detak tidak salah dihitung
                sensor.clear_fifo()
                detector.gap()
                last_tick = time.ticks_ms()
                gc.collect()

                # ======================================
                # PERINTAH DARI DASHBOARD
                # ======================================

                if command == "RECALIBRATE":
                    print("Perintah RECALIBRATE diterima: kalibrasi ulang.")
                    scorer.restart()
                    stress_ema = None
                    level = 0
                elif command:
                    print("Perintah belum dikenali:", command)
            else:
                print("Wi-Fi belum terhubung. Data tidak terkirim.")

    except Exception as e:
        print("Terjadi kesalahan pada program utama:", e)
        time.sleep(1)

    time.sleep_ms(10)
