// Beacon's web app: login, live status, relay buttons, stats.
// Talks only to the Beacon that served it (same address), never elsewhere.
"use strict";

const $ = (id) => document.getElementById(id);
const STATES = ["busy", "paused", "framing", "ready", "disconnected", "none"];
const POLL_MS = 700;
let state = null;            // the last /api/state answer
let tab = "status";
let pollTimer = null;
let statsTimer = null;
let failures = 0;

// ---------------------------------------------------------- appearance
// Each device picks its own: System (follows the phone or PC), Light, Dark, or
// Like Beacon (whatever Beacon's window uses). Kept on this device only.
const LOOK_KEY = "beacon-look";
let look = "system";
try { look = localStorage.getItem(LOOK_KEY) || "system"; } catch (e) {}

function applyLook() {
  const mode = look === "beacon" ? ((state && state.appearance) || "Dark").toLowerCase() : look;
  if (document.documentElement.dataset.theme !== mode) document.documentElement.dataset.theme = mode;
  document.querySelectorAll("[data-look]").forEach((b) => {
    const on = b.dataset.look === look;
    b.classList.toggle("on", on);
    b.setAttribute("aria-checked", on ? "true" : "false");
  });
}
document.querySelectorAll("[data-look]").forEach((b) => b.addEventListener("click", () => {
  look = b.dataset.look;
  try { localStorage.setItem(LOOK_KEY, look); } catch (e) {}
  applyLook();
}));
applyLook();

// ------------------------------------------------------------ requests
async function api(path, body) {
  const opts = { credentials: "same-origin", cache: "no-store" };
  if (body !== undefined) {
    opts.method = "POST";
    opts.headers = { "Content-Type": "application/json", "X-Beacon": "1" };
    opts.body = JSON.stringify(body);
  }
  const r = await fetch(path, opts);
  let data = {};
  try { data = await r.json(); } catch (e) { /* not JSON */ }
  return { status: r.status, data };
}

// --------------------------------------------------------------- login
async function start() {
  let me;
  try { me = (await api("/api/me")).data; }
  catch (e) { return showLogin("Can't reach Beacon. Are you on the shop's Wi-Fi?"); }
  if (me.logged_in) showApp(); else showLogin(me.password_set ? "" :
    "No password is set yet. Set one in Beacon: Settings › Phone & Wi-Fi.");
}

function showLogin(msg) {
  stopPolling();
  stopEvents();
  $("app").hidden = true;
  $("login").hidden = false;
  $("login-msg").textContent = msg || "";
  try { $("device").value = localStorage.getItem("beacon-device") || ""; } catch (e) {}
}

$("login-form").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const device = $("device").value.trim();
  try { localStorage.setItem("beacon-device", device); } catch (e) {}
  $("login-msg").textContent = "";
  let r;
  try { r = await api("/api/login", { password: $("password").value, device }); }
  catch (e) { $("login-msg").textContent = "Can't reach Beacon. Are you on the shop's Wi-Fi?"; return; }
  if (r.status === 200) { $("password").value = ""; showApp(); }
  else $("login-msg").textContent = r.data.message || "Couldn't log in.";
});

$("logout").addEventListener("click", async () => {
  if (!confirm("Log this device out of Beacon?")) return;
  try { await api("/api/logout", {}); } catch (e) {}
  showLogin("");
});

// ----------------------------------------------------------------- app
function showApp() {
  $("login").hidden = true;
  $("app").hidden = false;
  startPolling();
  startEvents();
  showBlocked();
}

function startPolling() {
  stopPolling();
  const tick = async () => {
    await refresh();
    pollTimer = setTimeout(tick, document.hidden ? 5000 : POLL_MS);
  };
  tick();
}

function stopPolling() {
  clearTimeout(pollTimer); pollTimer = null;
  clearInterval(statsTimer); statsTimer = null;
}

async function refresh() {
  let r;
  try { r = await api("/api/state"); }
  catch (e) { return offline(true); }
  if (r.status === 401) return showLogin("");
  if (r.status !== 200) return offline(true);
  offline(false);
  render(r.data);
}

function offline(on) {
  failures = on ? failures + 1 : 0;
  const show = failures >= 2;                       // one dropped request isn't news
  $("offline").hidden = !show;
  $("link-dot").classList.toggle("off", show);
  document.body.classList.toggle("stale", show);
}

// -------------------------------------------------------------- render
let lastState = null;
function render(s) {
  // A new status: a short "pop" of the orb and the title sliding in
  if (lastState !== null && s.state !== lastState) {
    [[document.querySelector(".orb-wrap"), "pop"], [$("title"), "swap"]].forEach(([e, c]) => {
      e.classList.remove(c);
      void e.offsetWidth;                       // restart the animation
      e.classList.add(c);
    });
  }
  lastState = s.state;
  state = s;
  applyLook();
  const root = document.documentElement;
  const body = document.body;
  STATES.forEach((k) => body.classList.toggle("state-" + k, s.state === k));
  // Beacon's Animations setting decides; Reduce Motion only tones the motion
  // down (see app.css), so Framing still looks different from Ready
  body.classList.toggle("animate", !!s.animate);
  body.classList.toggle("blink", !!s.blink && (s.state === "framing" || s.state === "disconnected"));
  root.style.setProperty("--c", s.color || "#475569");

  setText("title", s.title);
  setText("sub", s.subtitle);
  setHeader(s.job_name || "Live Laser Status");
  $("test-chip").hidden = !s.test;
  // The bar's space is always kept (only faded), so the orb doesn't move up
  // when a job starts
  const bar = $("bar");
  bar.classList.toggle("off", s.progress == null);
  if (s.progress != null) $("fill").style.width = s.progress + "%";
  setText("today", `Run time today ${s.today} · ${s.jobs_today} job${s.jobs_today === 1 ? "" : "s"}`);

  // The pill (very small windows)
  setText("pill-title", (s.title || "").toUpperCase());
  let t = "";
  if (s.state === "busy" && s.elapsed) {
    t = clock(s.elapsed);
    if (s.progress != null) t += ` · ${s.progress}%`;
  }
  setText("pill-time", t);

  renderRelays(s.relays || []);
  if (typeof renderConveyor === "function") renderConveyor(s.conveyor);
  drawOutlines();
}

function setText(id, text) {
  const el = $(id);
  if (el.textContent !== (text || "")) el.textContent = text || "";
}

// The header shows the job's name during a job, shrinking to fit before the
// buttons (then cut with "…", by CSS)
function setHeader(text) {
  const h = $("head");
  if (h.textContent !== text) { h.textContent = text; h.dataset.fit = ""; }
  const key = text + "|" + h.clientWidth;
  if (h.dataset.fit === key) return;
  h.dataset.fit = key;
  let size = 17;
  h.style.fontSize = size + "px";
  while (size > 13 && h.scrollWidth > h.clientWidth) {
    size -= 1;
    h.style.fontSize = size + "px";
  }
}

function clock(sec) {
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  const p = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
}

let relayKey = "";
function renderRelays(relays) {
  const key = JSON.stringify(relays);
  if (key === relayKey) return;
  relayKey = key;
  const box = $("relays");
  box.textContent = "";
  relays.forEach((x) => {
    const b = document.createElement("button");
    b.className = "relay" + (x.on ? " on" : "");
    const name = document.createElement("span");
    name.textContent = x.name;
    const sub = document.createElement("small");
    sub.textContent = (x.on ? "On" : "Off") + (x.auto ? " · auto" : "");
    b.append(name, sub);
    b.addEventListener("click", async () => {
      b.disabled = true;
      try { await api("/api/relay", { index: x.index }); } catch (e) {}
      relayKey = "";
      await refresh();
    });
    box.appendChild(b);
  });
}

// The card's and the pill's outlines: SVG rects sized to their boxes, so the
// dashes can march like Beacon's own Framing outline
function drawOutlines() {
  sizeRect($("outline-rect"), $("card"), 22);
  const pill = $("pill");
  sizeRect($("pill-rect"), pill, pill.clientHeight / 2);
}
function sizeRect(rect, box, radius) {
  const w = box.clientWidth, h = box.clientHeight;
  if (!w || !h) return;
  const sw = 2, half = sw / 2;
  rect.setAttribute("x", half); rect.setAttribute("y", half);
  rect.setAttribute("width", Math.max(0, w - sw)); rect.setAttribute("height", Math.max(0, h - sw));
  rect.setAttribute("rx", Math.max(0, radius - half)); rect.setAttribute("ry", Math.max(0, radius - half));
}
new ResizeObserver(() => { drawOutlines(); if (state) setHeader(state.job_name || "Live Laser Status"); })
  .observe(document.body);

// --------------------------------------------------------------- tabs
document.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
  tab = b.dataset.tab;
  document.querySelectorAll("[data-tab]").forEach((x) => x.classList.toggle("on", x === b));
  $("tab-status").hidden = tab !== "status";
  $("tab-stats").hidden = tab !== "stats";
  $("tab-sound").hidden = tab !== "sound";
  if (tab === "sound") soundPage();
  clearInterval(statsTimer); statsTimer = null;
  if (tab === "stats") { loadStats(); renderStats(); statsTimer = setInterval(loadStats, 15000); }
  else drawOutlines();
}));

function human(sec) {
  sec = Math.round(sec || 0);
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60);
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${sec % 60}s`;
  return `${sec}s`;
}

// Back from the background (phone unlocked, tab shown): update at once
document.addEventListener("visibilitychange", () => {
  document.body.classList.toggle("paused", document.hidden);   // no animation while unseen
  if (!document.hidden && !$("app").hidden) startPolling();
});

// --------------------------------------------------------------- sound
// Each device can play its own sound the moment a job finishes. Beacon
// sends the event live (/api/events waits until something happens); a device
// that wasn't listening right then (closed, asleep, locked) stays silent: an
// event older than a few seconds is never played.
const SOUND_KEY = "beacon-sound";
const MAX_AGE_MS = 8000;
const MAX_FILE = 5 * 1024 * 1024;
let snd = { on: false, name: "chime", volume: 80, repeat: 1 };
try { Object.assign(snd, JSON.parse(localStorage.getItem(SOUND_KEY) || "{}")); } catch (e) {}
let ctx = null;              // the AudioContext, made on the first click or tap
let customBuf = null;        // the decoded own sound file
let playing = [];            // what's sounding now (a new event stops it)

function saveSound() {
  try { localStorage.setItem(SOUND_KEY, JSON.stringify(snd)); } catch (e) {}
  showBlocked();
}

function audio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    ctx.onstatechange = showBlocked;
    // iPhone: play even with the ring/silent switch on silent
    try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch (e) {}
  }
  return ctx;
}

// Browsers only allow sound after a click, tap or key press on the page
function unlock() {
  const c = audio();
  if (c && c.state !== "running") c.resume().then(showBlocked, showBlocked);
}
["pointerdown", "keydown", "touchend"].forEach((t) =>
  document.addEventListener(t, unlock, { capture: true, passive: true }));

function showBlocked() {
  const blocked = snd.on && !$("app").hidden && (!ctx || ctx.state !== "running");
  $("sound-blocked").hidden = !blocked;
}
$("sound-blocked").addEventListener("click", () => { unlock(); setTimeout(showBlocked, 300); });

// Own sound file: kept in this browser's storage (IndexedDB), never uploaded
function db() {
  return new Promise((ok, fail) => {
    const r = indexedDB.open("beacon", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("files");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}
async function fileGet() {
  const d = await db();
  return new Promise((ok) => {
    const q = d.transaction("files").objectStore("files").get("sound");
    q.onsuccess = () => ok(q.result || null);
    q.onerror = () => ok(null);
  });
}
async function filePut(rec) {
  const d = await db();
  return new Promise((ok, fail) => {
    const t = d.transaction("files", "readwrite");
    t.objectStore("files").put(rec, "sound");
    t.oncomplete = ok; t.onerror = () => fail(t.error);
  });
}
async function loadCustom() {
  const c = audio();
  if (!c) return null;
  if (customBuf) return customBuf;
  const rec = await fileGet().catch(() => null);
  if (!rec) return null;
  // decodeAudioData takes over its buffer, so hand it a copy
  customBuf = await c.decodeAudioData(rec.data.slice(0));
  return customBuf;
}

// The built-in sounds, made on the spot (no sound files to load)
function tone(c, out, t, freq, dur, { type = "sine", level = 1, partials = [[1, 1]] } = {}) {
  partials.forEach(([ratio, amp]) => {
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.value = freq * ratio;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(level * amp, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur / ratio ** 0.3);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + dur + 0.05);
    playing.push(o);
  });
}
const BELL = [[1, 1], [2.0, 0.35], [2.76, 0.22], [5.4, 0.08]];
const SOUNDS = {
  chime:    (c, o, t) => { tone(c, o, t, 1318.5, 1.4, { partials: BELL, level: 0.5 });
                           tone(c, o, t + 0.22, 1046.5, 1.8, { partials: BELL, level: 0.5 }); return 2.1; },
  bell:     (c, o, t) => { tone(c, o, t, 880, 2.8, { partials: BELL, level: 0.6 }); return 2.9; },
  dingdong: (c, o, t) => { tone(c, o, t, 784, 1.2, { partials: BELL, level: 0.55 });
                           tone(c, o, t + 0.45, 622.3, 1.6, { partials: BELL, level: 0.55 }); return 2.1; },
  beeps:    (c, o, t) => { [0, 0.2, 0.4].forEach((d) => tone(c, o, t + d, 1760, 0.13, { type: "triangle", level: 0.5 }));
                           return 0.6; },
  alarm:    (c, o, t) => { for (let i = 0; i < 6; i++)
                             tone(c, o, t + i * 0.28, i % 2 ? 660 : 880, 0.26, { type: "square", level: 0.22 });
                           return 1.7; },
};

function stopSound() {
  playing.forEach((n) => { try { n.stop(); } catch (e) {} });
  playing = [];
}

async function playSound() {
  const c = audio();
  if (!c) throw new Error("This browser can't play sounds.");
  if (c.state !== "running") await c.resume().catch(() => {});
  if (c.state !== "running") { showBlocked(); throw new Error("blocked"); }
  stopSound();
  const out = c.createGain();
  out.gain.value = (snd.volume / 100) ** 2;          // a volume slider that feels even
  out.connect(c.destination);
  let t = c.currentTime + 0.05;
  const times = Math.max(1, Math.min(5, +snd.repeat || 1));
  if (snd.name === "custom") {
    const buf = await loadCustom();
    if (!buf) throw new Error("Choose a sound file first.");
    for (let i = 0; i < times; i++) {
      const s = c.createBufferSource();
      s.buffer = buf; s.connect(out); s.start(t);
      playing.push(s);
      t += buf.duration + 0.4;
    }
  } else {
    const make = SOUNDS[snd.name] || SOUNDS.chime;
    for (let i = 0; i < times; i++) t += make(c, out, t) + 0.35;
  }
}

// Live events
let evGen = 0;
let clockOff = -Infinity;    // Beacon's clock minus ours, from the freshest answer
function startEvents() {
  const gen = ++evGen;
  let seq = null;            // the first answer only sets where we are
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  (async () => {
    while (gen === evGen) {
      let r;
      try { r = await api("/api/events?after=" + (seq == null ? -1 : seq)); }
      catch (e) { await wait(3000); continue; }
      if (gen !== evGen || r.status === 401) return;
      if (r.status !== 200) { await wait(3000); continue; }
      const d = r.data;
      clockOff = Math.max(clockOff, d.now * 1000 - Date.now());
      const fresh = d.event && Date.now() + clockOff - d.event.at * 1000 < MAX_AGE_MS;
      if (seq != null && d.seq > seq && fresh && snd.on && d.event.kind === "finished") {
        playSound().catch(() => {});
      }
      seq = d.seq;
    }
  })();
}
function stopEvents() { evGen++; }

// The Sound page
function soundPage() {
  $("snd-on").checked = !!snd.on;
  $("snd-name").value = snd.name;
  $("snd-vol").value = snd.volume;
  $("snd-vol-out").textContent = snd.volume + "%";
  $("snd-repeat").value = String(snd.repeat);
  $("snd-custom").hidden = snd.name !== "custom";
  fileGet().then((rec) => { $("snd-file-name").textContent = rec ? rec.name : "No file chosen"; })
    .catch(() => {});
}
function sndMsg(text, bad) {
  const m = $("snd-msg");
  m.textContent = text || "";
  m.classList.toggle("bad", !!bad);
}
$("snd-on").addEventListener("change", (e) => {
  snd.on = e.target.checked; saveSound();
  sndMsg(snd.on ? "On. Keep this page open (it can be in the background on a PC)." : "");
});
$("snd-name").addEventListener("change", (e) => {
  snd.name = e.target.value; saveSound(); soundPage();
  if (snd.name !== "custom") playSound().catch(() => {});
});
$("snd-vol").addEventListener("input", (e) => {
  snd.volume = +e.target.value; $("snd-vol-out").textContent = snd.volume + "%";
});
$("snd-vol").addEventListener("change", () => { saveSound(); playSound().catch(() => {}); });
$("snd-repeat").addEventListener("change", (e) => { snd.repeat = +e.target.value; saveSound(); });
$("snd-test").addEventListener("click", async () => {
  sndMsg("");
  try { await playSound(); }
  catch (e) { sndMsg(e.message === "blocked" ? "The browser blocked the sound. Click again." : e.message, true); }
});
$("snd-file").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  if (f.size > MAX_FILE) return sndMsg("That file is too big (5 MB at most).", true);
  try {
    const data = await f.arrayBuffer();
    const c = audio();
    await c.decodeAudioData(data.slice(0));          // check it plays before keeping it
    await filePut({ name: f.name, data });
    customBuf = null;
    $("snd-file-name").textContent = f.name;
    sndMsg("Saved on this device.");
    playSound().catch(() => {});
  } catch (err) {
    sndMsg("That file can't be played here. Try an MP3, M4A or WAV.", true);
  }
});
soundPage();

// Inside the Beacon Android app: its Alerts bell in the header and a "This
// app" card in Settings (the app passes window.BeaconApp); logging out of the
// page would undo the app's own login, so switching Beacon replaces it
if (window.BeaconApp) {
  $("app-alerts").hidden = false;
  $("logout").hidden = true;
  $("app-card").hidden = false;
  try { $("app-name").textContent = BeaconApp.beaconName(); } catch (e) {}
  const alerts = () => { try { BeaconApp.openAlerts(); } catch (e) {} };
  $("app-alerts").addEventListener("click", alerts);
  $("app-alerts-btn").addEventListener("click", alerts);
  $("app-switch").addEventListener("click", () => { try { BeaconApp.switchBeacon(); } catch (e) {} });
}

// Inside the Beacon Android app the app's own Alerts play the sound (also
// with the phone locked), so the page's sound settings would only double it
if (/BeaconApp\//.test(navigator.userAgent)) {
  snd.on = false;
  ["sound-panel", "sound-note"].forEach((id) => { $(id).hidden = true; });
  $("app-sound-note").hidden = false;
}

["animationend"].forEach((t) => document.addEventListener(t, (e) => {
  if (e.animationName === "orb-pop") e.target.classList.remove("pop");
  if (e.animationName === "title-in") e.target.classList.remove("swap");
}));
start();
