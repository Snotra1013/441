"use strict";

const $ = (id) => document.getElementById(id);
const MAX_SECONDS = 180;

// 一律用 textContent 放文字，避免材料或 AI 回覆裡的內容被當成 HTML
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function svg(tag, attrs = {}, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text !== undefined) node.textContent = text;
  return node;
}

let toastTimer;
function toast(message) {
  $("toast").textContent = message;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 4000);
}

async function api(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new Error("連不到伺服器，請確認 python app.py 還在執行");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "發生錯誤，請再試一次");
  return data;
}

/* ---------- 分頁 ---------- */
document.querySelectorAll("nav button").forEach((button) => {
  button.addEventListener("click", () => {
    if (recorder) return toast("請先停止錄音");
    document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("active", b === button));
    document.querySelectorAll(".tab").forEach((t) => (t.hidden = t.id !== `tab-${button.dataset.tab}`));
    if (button.dataset.tab === "history") loadHistory();
  });
});

/* ---------- 材料 ---------- */
function updateCount() { $("count").textContent = $("material").value.length; }
$("material").addEventListener("input", updateCount);

$("file").addEventListener("change", async () => {
  const file = $("file").files[0];
  if (!file) return;
  const form = new FormData();
  form.append("file", file);
  try {
    const data = await api("/api/extract", { method: "POST", body: form });
    $("material").value = data.text;
    updateCount();
    if (data.truncated) toast("文章太長，只保留前面的部分");
  } catch (error) {
    toast(error.message);
  }
  $("file").value = "";
});

function showStep(name) {
  for (const step of ["material", "record", "report"]) $(`step-${step}`).hidden = step !== name;
  window.scrollTo(0, 0);
}

function resetRecording() {
  audioBlob = null;
  $("playback").hidden = true;
  $("playback").removeAttribute("src");
  $("typed").value = "";
  $("timer").textContent = "00:00";
  $("record").textContent = "開始錄音";
}

$("to-record").addEventListener("click", () => {
  if ($("material").value.trim().length < 30) return toast("材料太短了，至少 30 個字");
  resetRecording();
  showStep("record");
});
$("back").addEventListener("click", () => (recorder ? toast("請先停止錄音") : showStep("material")));
$("again").addEventListener("click", () => { resetRecording(); showStep("record"); });
$("new").addEventListener("click", () => { $("material").value = ""; updateCount(); showStep("material"); });

/* ---------- 錄音 ---------- */
let recorder = null;
let audioBlob = null;
let ticker;

// 瀏覽器錄出來的格式各不相同，統一轉成 16kHz 單聲道 WAV 再上傳
async function toWav(blob) {
  const context = new AudioContext();
  const decoded = await context.decodeAudioData(await blob.arrayBuffer());
  await context.close();
  const rate = 16000;
  const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * rate), rate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const samples = (await offline.startRendering()).getChannelData(0);

  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const write = (at, text) => [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  write(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); write(8, "WAVE");
  write(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  write(36, "data"); view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Blob([view], { type: "audio/wav" });
}

async function startRecording() {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    return toast("無法使用麥克風，請允許權限或改用打字");
  }
  const chunks = [];
  recorder = new MediaRecorder(stream);
  recorder.ondataavailable = (e) => chunks.push(e.data);
  recorder.onstop = async () => {
    clearInterval(ticker);
    stream.getTracks().forEach((t) => t.stop());
    recorder = null;
    $("record").classList.remove("recording");
    $("record").textContent = "重新錄音";
    try {
      audioBlob = await toWav(new Blob(chunks));
      $("playback").src = URL.createObjectURL(audioBlob);
      $("playback").hidden = false;
    } catch {
      toast("錄音處理失敗，請再錄一次");
    }
    $("submit").disabled = false;
  };
  recorder.start();
  audioBlob = null;
  $("playback").hidden = true;
  $("submit").disabled = true;
  $("record").textContent = "停止錄音";
  $("record").classList.add("recording");
  const started = Date.now();
  $("timer").textContent = "00:00";
  ticker = setInterval(() => {
    const s = Math.floor((Date.now() - started) / 1000);
    $("timer").textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    if (s >= MAX_SECONDS && recorder?.state === "recording") recorder.stop();
  }, 250);
}

$("record").addEventListener("click", () => (recorder ? recorder.stop() : startRecording()));

$("submit").addEventListener("click", async () => {
  const typed = $("typed").value.trim();
  if (!audioBlob && !typed) return toast("請先錄音，或打字寫下復述");
  const form = new FormData();
  form.append("material", $("material").value);
  if (audioBlob) form.append("audio", audioBlob, "retell.wav");
  else form.append("typed", typed);

  const busy = ["submit", "record", "back"];
  busy.forEach((id) => ($(id).disabled = true));
  $("submit").textContent = "評分中…";
  try {
    const data = await api("/api/evaluate", { method: "POST", body: form });
    $("report").replaceChildren(renderReport(data.report, data.title));
    showStep("report");
  } catch (error) {
    toast(error.message);
  }
  busy.forEach((id) => ($(id).disabled = false));
  $("submit").textContent = "送出評分";
});

/* ---------- 報告 ---------- */
function points(heading, items) {
  return el("div", {}, el("h3", { textContent: heading }),
    ...items.map((p) => el("div", { className: "point" },
      el("strong", { textContent: p.title }), el("p", { textContent: p.detail }))));
}

function renderReport(report, title) {
  const bars = Object.entries(window.DIMENSIONS).map(([key, label]) => {
    const fill = el("div", { className: "fill" });
    fill.style.width = `${report.scores[key] * 20}%`;
    return el("div", { className: "bar" }, el("span", { textContent: label }),
      el("div", { className: "track" }, fill), el("strong", { textContent: report.scores[key].toFixed(1) }));
  });
  const fold = (name, text) => el("details", {}, el("summary", { textContent: name }), el("p", { textContent: text }));
  return el("div", { className: "card" },
    el("div", { className: "score-head" },
      el("div", {}, el("h2", { textContent: report.is_demo ? "評分報告（示範）" : "評分報告" }),
        el("div", { className: "hint", textContent: title })),
      el("div", { className: "badge", textContent: `${report.score.toFixed(1)} / 5` })),
    ...bars,
    points("這次主要問題", report.problems),
    points("下次這樣提升", report.suggestions),
    fold("參考復述", report.reference),
    fold("你的復述文字", report.transcript));
}

/* ---------- 紀錄 ---------- */
let records = [];
let shown = new Date();

const pad = (n) => String(n).padStart(2, "0");
const average = (list) => list.reduce((a, b) => a + b, 0) / list.length;

async function loadHistory() {
  try {
    records = (await api("/api/records")).records;
  } catch (error) {
    return toast(error.message);
  }
  const scores = records.map((r) => r.score);
  $("stat-avg").textContent = scores.length ? average(scores).toFixed(1) : "–";
  $("stat-best").textContent = scores.length ? Math.max(...scores).toFixed(1) : "–";
  renderCalendar();
  renderRadar();
  renderTrend();
}

function renderCalendar() {
  const year = shown.getFullYear();
  const month = shown.getMonth();
  const prefix = `${year}-${pad(month + 1)}`;
  $("month").textContent = `${year} 年 ${month + 1} 月`;
  $("stat-days").textContent = new Set(records.filter((r) => r.date.startsWith(prefix)).map((r) => r.date)).size;
  $("day-detail").replaceChildren();

  const cells = [..."一二三四五六日"].map((d) => el("span", { className: "week", textContent: d }));
  const offset = (new Date(year, month, 1).getDay() + 6) % 7; // 星期一開頭
  for (let i = 0; i < offset; i++) cells.push(el("span"));
  const total = new Date(year, month + 1, 0).getDate();
  for (let d = 1; d <= total; d++) {
    const date = `${prefix}-${pad(d)}`;
    const found = records.filter((r) => r.date === date);
    if (!found.length) {
      cells.push(el("span", { className: "day", textContent: d }));
      continue;
    }
    const button = el("button", { className: "day", ariaLabel: `${date} 有 ${found.length} 次練習` },
      el("span", { textContent: d }), el("small", { textContent: "🌱" }));
    button.addEventListener("click", () => {
      document.querySelectorAll(".day.selected").forEach((b) => b.classList.remove("selected"));
      button.classList.add("selected");
      $("day-detail").replaceChildren(...[...found].reverse().map((r) =>
        renderReport(r.report, `${r.date} ${r.created_at.slice(11, 16)}｜${r.title}`)));
    });
    cells.push(button);
  }
  $("calendar").replaceChildren(...cells);
}

$("prev").addEventListener("click", () => { shown = new Date(shown.getFullYear(), shown.getMonth() - 1, 1); renderCalendar(); });
$("next").addEventListener("click", () => { shown = new Date(shown.getFullYear(), shown.getMonth() + 1, 1); renderCalendar(); });

function renderRadar() {
  if (records.length < 3) {
    return $("radar").replaceChildren(el("p", { className: "hint",
      textContent: `完成 3 次練習後解鎖，目前 ${records.length} / 3 次。` }));
  }
  const entries = Object.entries(window.DIMENSIONS);
  const at = (i, r) => {
    const angle = (Math.PI * 2 * i) / entries.length - Math.PI / 2;
    return [170 + Math.cos(angle) * r, 130 + Math.sin(angle) * r];
  };
  const polygon = (radius) => entries.map((_, i) => at(i, radius(i)).join(",")).join(" ");
  const chart = svg("svg", { class: "chart", viewBox: "0 0 340 250", role: "img", "aria-label": "五項能力平均分" });
  for (let level = 1; level <= 5; level++) {
    chart.append(svg("polygon", { points: polygon(() => level * 18), fill: "none", stroke: "#f1e4d6" }));
  }
  const means = entries.map(([key]) => average(records.map((r) => r.report.scores[key])));
  chart.append(svg("polygon", { points: polygon((i) => means[i] * 18), fill: "rgba(232,130,95,.3)", stroke: "#e8825f", "stroke-width": 2 }));
  entries.forEach(([, label], i) => {
    const [x, y] = at(i, 112);
    chart.append(svg("text", { x, y: y + 4, "text-anchor": "middle" }, `${label} ${means[i].toFixed(1)}`));
  });
  $("radar").replaceChildren(chart);
}

function renderTrend() {
  const recent = records.slice(-7);
  if (!recent.length) return $("trend").replaceChildren(el("p", { className: "hint", textContent: "還沒有紀錄。" }));
  const chart = svg("svg", { class: "chart", viewBox: "0 0 340 150", role: "img", "aria-label": "最近分數" });
  recent.forEach((r, i) => {
    const x = 14 + i * 46;
    const height = r.score * 20;
    chart.append(
      svg("rect", { x, y: 125 - height, width: 30, height, rx: 8, fill: "#f4b393" }),
      svg("text", { x: x + 15, y: 119 - height, "text-anchor": "middle" }, r.score.toFixed(1)),
      svg("text", { x: x + 15, y: 143, "text-anchor": "middle" }, r.date.slice(5).replace("-", "/")));
  });
  $("trend").replaceChildren(chart);
}

$("clear").addEventListener("click", async () => {
  if (!confirm("確定要清除所有練習紀錄嗎？清除後無法復原。")) return;
  try {
    await api("/api/records", { method: "DELETE" });
    records = [];
    toast("紀錄已清除");
  } catch (error) {
    toast(error.message);
  }
});
