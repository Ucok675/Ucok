"""Driver minimal MAX30102 (MicroPython). Hanya membaca kanal IR dengan 100 sampel/detik.

Pengaturan: rata-rata 4 sampel @ 400 Hz => 100 sampel/detik, ADC 4096 nA, pulse width 411 us (18 bit).
"""
import time

ADDR = 0x57

REG_OVF = 0x05
REG_FIFO_WR = 0x04
REG_FIFO_RD = 0x06
REG_FIFO_DATA = 0x07
REG_FIFO_CFG = 0x08
REG_MODE = 0x09
REG_SPO2_CFG = 0x0A
REG_LED1 = 0x0C   # merah
REG_LED2 = 0x0D   # IR
REG_PART_ID = 0xFF


class MAX30102:
    def __init__(self, i2c, addr=ADDR):
        self.i2c = i2c
        self.addr = addr

    def _r8(self, reg):
        return self.i2c.readfrom_mem(self.addr, reg, 1)[0]

    def _w8(self, reg, val):
        self.i2c.writeto_mem(self.addr, reg, bytes([val]))

    def setup(self, led_current=0x3C):
        """led_current: 0x00-0xFF (0x3C ~ 12 mA). Naikkan jika sinyal lemah, turunkan jika jenuh."""
        part = self._r8(REG_PART_ID)          # error OSError di sini = sensor tidak terdeteksi
        if part != 0x15:
            print("Peringatan: part id 0x%02X (MAX30102 seharusnya 0x15)" % part)

        self._w8(REG_MODE, 0x40)              # reset
        for _ in range(20):
            time.sleep_ms(10)
            if not (self._r8(REG_MODE) & 0x40):
                break

        self._w8(REG_FIFO_CFG, 0x50)          # avg 4, rollover aktif
        self._w8(REG_SPO2_CFG, 0x2F)          # ADC 4096 nA, 400 Hz, 411 us
        self._w8(REG_LED1, led_current)
        self._w8(REG_LED2, led_current)
        self._w8(REG_MODE, 0x03)              # mode SpO2: merah + IR
        self.clear_fifo()

    def clear_fifo(self):
        self._w8(REG_FIFO_WR, 0)
        self._w8(REG_OVF, 0)
        self._w8(REG_FIFO_RD, 0)

    def read_ir(self):
        """Mengembalikan (daftar_nilai_IR, overflow). overflow=True berarti ada sampel yang hilang."""
        overflow = self._r8(REG_OVF) > 0
        if overflow:
            n = 32
        else:
            n = (self._r8(REG_FIFO_WR) - self._r8(REG_FIFO_RD)) & 0x1F
        out = []
        for _ in range(n):
            d = self.i2c.readfrom_mem(self.addr, REG_FIFO_DATA, 6)   # 3 byte merah + 3 byte IR
            out.append(((d[3] << 16) | (d[4] << 8) | d[5]) & 0x3FFFF)
        return out, overflow
