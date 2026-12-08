const API_URL = "receive.php";
const COMMAND_URL = "send.php";
const MAX_POINTS = 120;       // jumlah pembacaan di grafik (120 x 10 detik = 20 menit)
const POLL_MS = 3000;         // dashboard memeriksa data baru tiap 3 detik
const OFFLINE_AFTER_S = 45;   // dianggap offline jika tidak ada kiriman selama ini

const LEVELS = [
  { name: "Stres rendah", css: "level-low", hint: "tampak tenang" },
  { name: "Stres sedang", css: "level-mid", hint: "coba tarik napas dalam" },
  { name: "Stres tinggi", css: "level-high", hint: "istirahat sejenak" },
];

let devices = [];
let readings = [];
let selectedDevice = "";
let metric = "stress";
let requestInProgress = false;
let sendingCommand = false;

const searchInput = document.getElementById("deviceSearch");
const deviceSelect = document.getElementById("deviceSelect");
const deviceSendForm = document.getElementById("deviceSendForm");
const sendButton = document.getElementById("sendButton");
const sendTarget = document.getElementById("sendTarget");
const deviceSendStatus = document.getElementById("deviceSendStatus");
const notice = document.getElementById("notice");

function renderDevices() {
  IoTStyle.renderDevices(devices, selectedDevice, searchInput.value, selectDevice);
}

function updateDevices(deviceIds) {
  const previousSelection = selectedDevice;
  devices = [...new Set(deviceIds.filter((id) => typeof id === "string" && id.trim()))];
  selectedDevice = devices.includes(previousSelection) ? previousSelection : (devices[0] || "");

  const options = [new Option(devices.length ? "Pilih perangkat..." : "Menunggu perangkat...", "")];
  for (const deviceId of devices) options.push(new Option(deviceId, deviceId));
  deviceSelect.replaceChildren(...options);
  deviceSelect.value = selectedDevice;
  document.getElementById("deviceTotal").textContent = `${devices.length} opsi`;
  updateSendTarget();
  renderDevices();
}

function selectDevice(id) {
  selectedDevice = id;
  deviceSelect.value = id;
  updateSendTarget();
  setSendStatus("");
  readings = [];
  renderDevices();
  redraw();
  refreshReadings();
}

function updateSendTarget() {
  sendTarget.textContent = selectedDevice || "Pilih perangkat";
  sendButton.disabled = sendingCommand || !selectedDevice || !devices.includes(selectedDevice);
}

function setSendStatus(message, state = "") {
  deviceSendStatus.textContent = message;
  deviceSendStatus.dataset.state = state;
}

function setConnection(label, color) {
  document.getElementById("connectionStatus").textContent = label;
  document.getElementById("connectionDot").style.background = color;
}

function showNotice(text, kind = "") {
  notice.hidden = !text;
  notice.textContent = text || "";
  notice.className = `notice ${kind}`.trim();
}

const timeOf = (iso) => new Date(iso).toLocaleTimeString("id-ID", { hour12: false });

function redraw() {
  const count = IoTStyle.drawChart(readings, metric);
  document.getElementById("chartTitle").textContent = IoTStyle.METRICS[metric].title;
  document.getElementById("chartCount").textContent = `${readings.length} pembacaan terakhir`;
  document.getElementById("dataStatus").textContent = !readings.length
    ? `Belum ada data · ${selectedDevice || "-"}`
    : count ? `Menerima data · ${selectedDevice}` : `Menunggu nilai valid · ${selectedDevice}`;
}

function renderLatest(latest, ageSeconds) {
  const offline = ageSeconds > OFFLINE_AFTER_S;
  const stressValue = document.getElementById("stressValue");
  const stressLevel = document.getElementById("stressLevel");
  const stressBadge = document.getElementById("stressBadge");
  stressLevel.className = "stat-caption";

  document.getElementById("bpmValue").innerHTML = latest.finger && latest.bpm > 0 ? `${Math.round(latest.bpm)}<small> BPM</small>` : "--<small> BPM</small>";
  document.getElementById("rmssdValue").innerHTML = latest.finger && latest.rmssd !== null ? `${Math.round(latest.rmssd)}<small> ms</small>` : "--<small> ms</small>";
  document.getElementById("gsrValue").textContent = Math.round(latest.gsr).toLocaleString("id-ID");
  document.getElementById("lastUpdated").textContent = `Data terakhir ${timeOf(latest.received_at)}`;

  if (offline) {
    setConnection("PERANGKAT OFFLINE", "#e87979");
    showNotice(`Perangkat tidak mengirim data sejak ${timeOf(latest.received_at)}. Cek daya dan WiFi ESP32.`, "error");
    stressBadge.textContent = "OFFLINE";
  } else {
    setConnection("PERANGKAT ONLINE", "#36c68e");
    stressBadge.textContent = "LIVE";
  }

  if (latest.calibrating) {
    stressValue.textContent = "--";
    stressLevel.textContent = `Kalibrasi ${latest.progress}%`;
    if (!offline) showNotice(latest.finger
      ? `Kalibrasi baseline ${latest.progress}%: duduk tenang dan rileks, jangan banyak bergerak.`
      : "Kalibrasi menunggu: tempelkan jari di sensor MAX30102.", "info");
  } else if (!latest.finger) {
    stressValue.textContent = "--";
    stressLevel.textContent = "Jari tidak terdeteksi";
    if (!offline) showNotice("Jari tidak terdeteksi: tempelkan jari di sensor MAX30102.", "");
  } else if (!(latest.bpm > 0)) {
    stressValue.textContent = "--";
    stressLevel.textContent = "Mengukur detak…";
    if (!offline) showNotice("Mengukur detak jantung… tahan jari diam beberapa detik.", "info");
  } else {
    const level = LEVELS[latest.level] || LEVELS[0];
    stressValue.textContent = Math.round(latest.stress);
    stressLevel.textContent = `${level.name} · ${level.hint}`;
    stressLevel.classList.add(level.css);
    if (!offline) showNotice("");
  }
}

function clearLatest() {
  for (const id of ["stressValue"]) document.getElementById(id).textContent = "--";
  document.getElementById("stressLevel").textContent = "Belum ada data";
  document.getElementById("bpmValue").innerHTML = "--<small> BPM</small>";
  document.getElementById("rmssdValue").innerHTML = "--<small> ms</small>";
  document.getElementById("gsrValue").textContent = "--";
  document.getElementById("lastUpdated").textContent = "Data terakhir --:--:--";
}

async function sendCommand(event) {
  event.preventDefault();
  const deviceId = selectedDevice;
  if (!deviceId || !devices.includes(deviceId)) {
    setSendStatus("Pilih device_id yang terdaftar terlebih dahulu.", "error");
    return;
  }

  sendingCommand = true;
  updateSendTarget();
  setSendStatus(`Mengirim ke ${deviceId}...`);
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(COMMAND_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device_id: deviceId, message: "RECALIBRATE" }),
      signal: controller.signal,
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result || !result.ok) {
      throw new Error(result && result.error ? result.error : `Pengiriman gagal (HTTP ${response.status}).`);
    }
    setSendStatus(`${result.message} ESP32 menerimanya pada pengiriman data berikutnya (maks ±10 detik).`, "success");
  } catch (error) {
    setSendStatus(error.name === "AbortError" ? `Waktu pengiriman ke ${deviceId} habis.` : `${error.message}`, "error");
    console.error("Gagal mengirim perintah:", error);
  } finally {
    window.clearTimeout(timeoutId);
    sendingCommand = false;
    updateSendTarget();
  }
}

async function refreshReadings() {
  if (requestInProgress) return;
  requestInProgress = true;
  try {
    let result;
    let requestedDevice = selectedDevice;
    while (true) {
      const query = new URLSearchParams({ limit: String(MAX_POINTS) });
      if (requestedDevice) query.set("device_id", requestedDevice);
      const response = await fetch(`${API_URL}?${query.toString()}`, { cache: "no-store" });
      if (response.status === 401) {
        setConnection("LOGIN DIPERLUKAN", "#e5a842");
        showNotice("Login diperlukan. Muat ulang halaman lalu masukkan user & password dashboard.", "error");
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      result = await response.json();
      if (!result.ok || !Array.isArray(result.data) || !Array.isArray(result.devices)) {
        throw new Error(result.error || "Respons endpoint tidak valid");
      }

      updateDevices(result.devices);
      if (requestedDevice === selectedDevice) break;
      requestedDevice = selectedDevice;
    }

    readings = result.data.filter((r) => Number.isFinite(Number(r.gsr)) && Number.isFinite(Date.parse(r.received_at)));
    if (readings.length) {
      const latest = readings[readings.length - 1];
      const age = (Date.parse(result.server_time) - Date.parse(latest.received_at)) / 1000;
      renderLatest(latest, Number.isFinite(age) ? age : 0);
    } else {
      clearLatest();
      setConnection(devices.length ? "TERHUBUNG" : "MENUNGGU PERANGKAT", "#e5a842");
      showNotice(devices.length ? "" : "Belum ada perangkat yang mengirim data. Nyalakan ESP32 dan pastikan WiFi serta API key benar.", "info");
    }
    redraw();
  } catch (error) {
    console.error("Gagal memuat data:", error);
    setConnection("SERVER OFFLINE", "#e87979");
    document.getElementById("dataStatus").textContent = "Tidak dapat mengambil data dari server";
    document.getElementById("dataStatusDot").style.background = "#e87979";
  } finally {
    requestInProgress = false;
  }
}

searchInput.addEventListener("input", renderDevices);
deviceSelect.addEventListener("change", () => selectDevice(deviceSelect.value));
deviceSendForm.addEventListener("submit", sendCommand);
document.getElementById("exportButton").addEventListener("click", () => IoTStyle.exportCsv(readings, selectedDevice));
document.getElementById("metricTabs").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-metric]");
  if (!button) return;
  metric = button.dataset.metric;
  document.querySelectorAll("#metricTabs button").forEach((item) => item.classList.toggle("active", item === button));
  redraw();
});
window.addEventListener("resize", redraw);

renderDevices();
IoTStyle.updateDate();
refreshReadings();
window.setInterval(refreshReadings, POLL_MS);
window.setInterval(() => IoTStyle.updateDate(), 60000);
if ("ResizeObserver" in window) {
  new ResizeObserver(redraw).observe(document.getElementById("sensorChart").parentElement);
}
