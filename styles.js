const METRICS = {
  stress: { title: "Grafik skor stres", color: "#6259df", fixed: [0, 100], zones: true },
  bpm: { title: "Grafik detak jantung (BPM)", color: "#ee6877" },
  rmssd: { title: "Grafik HRV (RMSSD, ms)", color: "#24ad79" },
  gsr: { title: "Grafik GSR (nilai ADC)", color: "#e5a842" },
};

// Nilai untuk grafik; null = tidak ditampilkan (jari tidak menempel / masih kalibrasi / belum cukup data)
function metricValue(reading, metric) {
  if (metric === "stress") return reading.finger && !reading.calibrating && reading.bpm > 0 ? reading.stress : null;
  if (metric === "bpm") return reading.finger && reading.bpm > 0 ? reading.bpm : null;
  if (metric === "rmssd") return reading.finger && reading.rmssd !== null ? reading.rmssd : null;
  return reading.gsr;
}

window.IoTStyle = {
  METRICS,
  metricValue,

  renderDevices(devices, selectedDevice, query, onSelect) {
    const deviceList = document.getElementById("deviceList");
    const normalizedQuery = query.trim().toLowerCase();
    const visibleDevices = devices.filter((device) => device.toLowerCase().includes(normalizedQuery));
    deviceList.replaceChildren();

    if (visibleDevices.length === 0) {
      const empty = document.createElement("li");
      empty.className = "empty-state";
      empty.textContent = devices.length ? "Perangkat tidak ditemukan." : "Belum ada perangkat yang mengirim data.";
      deviceList.append(empty);
      return;
    }

    for (const deviceId of visibleDevices) {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className = `device-item${selectedDevice === deviceId ? " selected" : ""}`;
      button.setAttribute("aria-pressed", String(selectedDevice === deviceId));
      button.innerHTML = `<span class="device-icon" aria-hidden="true">⌁</span>
        <span class="device-info"><span class="device-name"></span><span class="device-meta"></span></span>
        <span class="device-status">PILIH</span>`;
      button.querySelector(".device-name").textContent = deviceId;
      button.querySelector(".device-meta").textContent = `device_id ${deviceId}`;
      button.addEventListener("click", () => onSelect(deviceId));
      item.append(button);
      deviceList.append(item);
    }
  },

  // Menggambar grafik; mengembalikan jumlah titik bernilai yang tergambar
  drawChart(readings, metric) {
    const canvas = document.getElementById("sensorChart");
    const context = canvas.getContext("2d");
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return 0;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(bounds.width * ratio);
    canvas.height = Math.round(bounds.height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, bounds.width, bounds.height);

    const config = METRICS[metric];
    const padding = { top: 13, right: 10, bottom: 27, left: 44 };
    const width = bounds.width - padding.left - padding.right;
    const height = bounds.height - padding.top - padding.bottom;
    const points = readings.length;
    const values = readings.map((reading) => metricValue(reading, metric));
    const valid = values.filter((value) => value !== null);

    let minimum;
    let maximum;
    if (config.fixed) {
      [minimum, maximum] = config.fixed;
    } else if (valid.length) {
      const low = Math.min(...valid);
      const high = Math.max(...valid);
      const pad = Math.max((high - low) * 0.15, metric === "bpm" ? 4 : 2);
      minimum = Math.floor(low - pad);
      maximum = Math.ceil(high + pad);
    } else {
      minimum = 0;
      maximum = 100;
    }

    const yOf = (value) => padding.top + height * (maximum - value) / (maximum - minimum);
    const xOf = (index) => padding.left + width * (points === 1 ? 0.5 : index / (points - 1));
    const chartColor = getComputedStyle(document.documentElement).getPropertyValue("--muted").trim();
    const chartLine = getComputedStyle(document.documentElement).getPropertyValue("--line").trim();

    if (config.zones) {
      const bands = [[0, 33, "rgba(36,173,121,.09)"], [33, 66, "rgba(229,168,66,.11)"], [66, 100, "rgba(232,121,121,.11)"]];
      for (const [from, to, color] of bands) {
        context.fillStyle = color;
        context.fillRect(padding.left, yOf(to), width, yOf(from) - yOf(to));
      }
    }

    context.font = "11.333px system-ui, sans-serif";
    context.textAlign = "right";
    context.textBaseline = "middle";
    for (let row = 0; row <= 4; row += 1) {
      const y = padding.top + height * row / 4;
      const value = maximum - (maximum - minimum) * row / 4;
      context.beginPath();
      context.moveTo(padding.left, y);
      context.lineTo(bounds.width - padding.right, y);
      context.strokeStyle = chartLine;
      context.lineWidth = 1;
      context.stroke();
      context.fillStyle = chartColor;
      context.fillText(String(Math.round(value)), padding.left - 8, y);
    }

    for (let tick = 0; tick <= 4; tick += 1) {
      const x = padding.left + width * tick / 4;
      context.textAlign = tick === 4 ? "right" : "center";   // label paling kanan jangan terpotong
      context.fillStyle = chartColor;
      const readingIndex = Math.round((points - 1) * tick / 4);
      const label = points ? new Date(readings[readingIndex].received_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false }) : "--:--";
      context.fillText(label, x, bounds.height - 10);
    }

    if (valid.length === 0) {
      context.textAlign = "center";
      context.fillStyle = chartColor;
      context.fillText(points ? "Belum ada nilai valid (tempelkan jari / tunggu kalibrasi)" : "Menunggu data dari perangkat...", padding.left + width / 2, padding.top + height / 2);
      return 0;
    }

    context.strokeStyle = config.color;
    context.lineWidth = 2;
    context.lineJoin = "round";
    context.lineCap = "round";
    context.beginPath();
    let penDown = false;
    values.forEach((value, index) => {
      if (value === null) { penDown = false; return; }
      if (penDown) context.lineTo(xOf(index), yOf(value));
      else context.moveTo(xOf(index), yOf(value));
      penDown = true;
    });
    context.stroke();

    if (points <= 80) {
      context.fillStyle = config.color;
      values.forEach((value, index) => {
        if (value === null) return;
        context.beginPath();
        context.arc(xOf(index), yOf(value), 2.5, 0, Math.PI * 2);
        context.fill();
      });
    }
    return valid.length;
  },

  updateDate() {
    const now = new Date();
    document.getElementById("currentDate").textContent = now.toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  },

  exportCsv(readings, selectedDevice) {
    const cell = (value) => (value === null || value === undefined ? "" : value);
    const rows = ["waktu,perangkat,bpm,hrv_rmssd_ms,gsr,skor_stres,level,jari_menempel,kalibrasi"];
    readings.forEach((r) => rows.push([r.received_at, selectedDevice, r.bpm, cell(r.rmssd), r.gsr, r.stress, r.level, r.finger, r.calibrating].join(",")));
    const file = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = `${selectedDevice}-stres.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  },
};

const menuButton = document.getElementById("menuButton");
const backdrop = document.getElementById("sidebarBackdrop");

function closeSidebar() {
  document.body.classList.remove("sidebar-open");
  menuButton.setAttribute("aria-expanded", "false");
}

menuButton.addEventListener("click", () => {
  const open = document.body.classList.toggle("sidebar-open");
  menuButton.setAttribute("aria-expanded", String(open));
});
backdrop.addEventListener("click", closeSidebar);
document.querySelectorAll(".nav-link").forEach((link) => link.addEventListener("click", () => {
  document.querySelectorAll(".nav-link").forEach((item) => item.classList.toggle("active", item === link));
  closeSidebar();
}));
