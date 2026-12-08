"""Algoritma detak jantung, HRV, dan skor stres. Python murni, jalan di MicroPython maupun PC."""
import math


class BeatDetector:
    """Mendeteksi detak dari sinyal IR (100 sampel/detik) dan menghitung BPM + HRV (RMSSD)."""

    MIN_AMP = 80          # amplitudo minimum (satuan ADC) agar dianggap detak, bukan noise
    PEAK_FRAC = 0.55      # puncak harus > 55% dari amplitudo terkini (menolak puncak sekunder/dicrotic)
    MIN_IBI = 400         # ms  (maks 150 BPM)
    MAX_IBI = 2000        # ms  (min 30 BPM)

    def __init__(self, fs=100):
        self.fs = fs
        self.dt = 1000.0 / fs
        self.reset()

    def reset(self):
        """Dipanggil saat jari baru ditempel / dilepas."""
        self.dc = None
        self.lp = 0.0
        self.amp = 0.0            # referensi prominence puncak (meluruh pelan)
        self.trough = 0.0         # nilai terendah sejak puncak terakhir
        self.y1 = 0.0
        self.y2 = 0.0
        self.n = 0
        self.last_beat = None
        self.linked = False       # apakah IBI berikutnya langsung menyambung dengan IBI sebelumnya
        self.misses = 0           # ketidakcocokan beruntun terhadap riwayat interval
        self.ibis = []            # daftar (ibi_ms, linked)
        self.bpm = 0.0

    def gap(self):
        """Dipanggil saat ada sampel hilang (mis. setelah kirim data). Memutus rantai interval."""
        self.last_beat = None
        self.linked = False

    def update(self, ir):
        self.n += 1
        t = self.n * self.dt
        if self.dc is None:
            self.dc = float(ir)
        self.dc += 0.01 * (ir - self.dc)          # estimasi komponen DC (high-pass ~0.16 Hz)
        self.lp += 0.25 * ((ir - self.dc) - self.lp)   # low-pass ~4 Hz
        y = self.lp
        self.amp *= 0.997
        if y < self.trough:
            self.trough = y

        # puncak lokal di sampel sebelumnya (y1); tingginya diukur dari lembah terakhir (prominence)
        if self.n > 2 * self.fs and self.y1 > self.y2 and self.y1 >= y:
            prom = self.y1 - self.trough
            if prom > max(self.PEAK_FRAC * self.amp, self.MIN_AMP):
                denom = self.y2 - 2 * self.y1 + y
                off = 0.5 * (self.y2 - y) / denom if denom else 0.0   # interpolasi parabola
                if self._register(t - self.dt + off * self.dt):
                    self.amp = max(self.amp, prom)
                    self.trough = self.y1
        self.y2 = self.y1
        self.y1 = y

    def _median(self, vals):
        s = sorted(vals)
        return s[len(s) // 2]

    def _register(self, tb):
        if self.last_beat is None:
            self.last_beat = tb
            return True
        ibi = tb - self.last_beat
        if ibi < self.MIN_IBI:
            return False                            # terlalu cepat: abaikan (puncak palsu / dicrotic)
        if ibi > self.MAX_IBI:
            self.last_beat = tb                     # ada detak terlewat: mulai rantai baru
            self.linked = False
            return True
        if len(self.ibis) >= 3:
            med = self._median([x[0] for x in self.ibis[-5:]])
            if ibi < 0.75 * med or ibi > 1.35 * med:
                self.misses += 1
                if self.misses >= 3:                # riwayat kemungkinan salah: buang dan pelajari ulang
                    self.ibis = []
                    self.misses = 0
                    self.bpm = 0.0
                    self.last_beat = tb
                    self.linked = False
                    return True
                if ibi < 0.75 * med:
                    return False                    # puncak palsu: tunggu detak asli
                self.last_beat = tb                 # detak terlewat: mulai rantai baru
                self.linked = False
                return True
        self.misses = 0
        self.ibis.append((ibi, self.linked))
        if len(self.ibis) > 40:
            self.ibis.pop(0)
        self.linked = True
        self.last_beat = tb
        self.bpm = 60000.0 / self._median([x[0] for x in self.ibis[-5:]])
        return True

    def rmssd(self):
        """RMSSD (ms) dari pasangan interval yang berurutan. None jika data belum cukup."""
        s = 0.0
        c = 0
        for i in range(1, len(self.ibis)):
            prev = self.ibis[i - 1][0]
            cur, linked = self.ibis[i]
            # hanya pasangan berurutan; selisih >20% dianggap artefak (aturan umum analisis HRV)
            if linked and abs(cur - prev) <= 0.2 * prev:
                s += (cur - prev) ** 2
                c += 1
        if c < 8:
            return None
        return math.sqrt(s / c)


class StressScorer:
    """Kalibrasi baseline saat rileks, lalu hitung skor stres 0-100 relatif terhadap baseline."""

    def __init__(self, need=60, gsr_up=True):
        self.need = need            # jumlah detik data valid untuk kalibrasi
        self.gsr_up = gsr_up        # True: nilai ADC GSR naik saat stres
        self.restart()

    def restart(self):
        self.calibrating = True
        self.n = 0
        self.sg = self.sb = 0.0
        self.rm = []                # nilai RMSSD selama kalibrasi
        self.bg = self.bb = 1.0
        self.br = None

    def progress(self):
        return 100 if not self.calibrating else int(100 * self.n / self.need)

    def add(self, bpm, rmssd, gsr):
        self.n += 1
        self.sg += gsr
        self.sb += bpm
        if rmssd is not None:
            self.rm.append(rmssd)
        if self.n >= self.need:
            self.bg = max(self.sg / self.n, 1.0)
            self.bb = self.sb / self.n
            self.br = sorted(self.rm)[len(self.rm) // 2] if len(self.rm) >= 5 else None   # median: tahan terhadap nilai aneh
            self.calibrating = False

    @staticmethod
    def _clamp(x):
        return 0.0 if x < 0 else (1.0 if x > 1 else x)

    def score(self, bpm, rmssd, gsr):
        """Mengembalikan (skor 0-100, level 0/1/2)."""
        dev = (gsr - self.bg) / self.bg
        if not self.gsr_up:
            dev = -dev
        parts = [(0.5, self._clamp(dev / 0.25)),                      # GSR +25% = maksimal
                 (0.3, self._clamp((bpm - self.bb) / 20.0))]          # +20 BPM = maksimal
        if rmssd is not None and self.br:
            parts.append((0.2, self._clamp((self.br - rmssd) / (0.5 * self.br))))  # HRV turun 50% = maksimal
        wsum = sum(w for w, _ in parts)
        stress = 100.0 * sum(w * s for w, s in parts) / wsum
        level = 0 if stress < 33 else (1 if stress < 66 else 2)
        return stress, level
