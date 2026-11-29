// Beacon's web app: Statistics (the same six sections as the desktop app:
// Usage, Costs, Jobs, Customers, Quote, Maintenance) and the conveyor
// controls. Beacon sends the raw numbers (/api/stats); everything is summed
// and drawn here, so the PC does almost no work for it.
"use strict";

let stats = null;            // the last /api/stats answer
let sub = "usage";
// A list, not an object: JavaScript would sort number-like keys ("0" first)
const RANGES = [["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"],
                ["365", "Last 12 months"], ["0", "All time"]];
const USAGE_CHARTS = { day: "Run time per day", week: "Run time per week", month: "Run time per month",
                       cum: "Cumulative run time", hours: "Time of day", weekdays: "Day of week",
                       heat: "Heatmap (day × hour)", jobs: "Jobs per day" };
const COST_CHARTS = { day: "Cost per day", week: "Cost per week", month: "Cost per month",
                      cum: "Cumulative cost", hours: "Cost by time of day",
                      weekdays: "Cost by day of week", parts: "Cost breakdown per hour" };
const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ------------------------------------------------------------- helpers
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function rate() { return stats ? stats.parts.reduce((a, p) => a + p[1], 0) : 0; }
function money(v) {
  const c = (stats && stats.currency) || "$";
  return c + (v || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function iso(d) { return d.toISOString().slice(0, 10); }
function dayOf(s) { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); }
function todayUTC() { const n = new Date(); return new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())); }
function addDays(d, n) { return new Date(d.getTime() + n * 86400000); }
function wdIndex(d) { return (d.getUTCDay() + 6) % 7; }   // Monday = 0
function startOf(days) { return days ? addDays(todayUTC(), -(days - 1)) : (stats.days.length ? dayOf(stats.days[0][0]) : todayUTC()); }
function inRange(rows, days) { const s = iso(startOf(days)); return rows.filter((r) => r[0] >= s); }
function runSince(days) { return inRange(stats.days, days).reduce((a, r) => a + r[1], 0); }
function jobsSince(days) { return inRange(stats.days, days).reduce((a, r) => a + r[2], 0); }
function plural(n, w) { return `${n} ${w}${n === 1 ? "" : "s"}`; }

// Numbers count up briefly when a section is first shown (cheap: one rAF loop)
let countJobs = [];
function setCard(card, value, subText, num, fmt) {
  card.querySelector("b").textContent = value;
  card.querySelector("small").textContent = subText || "";
  if (num && fmt && !matchMedia("(prefers-reduced-motion: reduce)").matches) countJobs.push([card.querySelector("b"), num, fmt]);
}
function runCounts() {
  const jobs = countJobs; countJobs = [];
  if (!jobs.length) return;
  const t0 = performance.now(), dur = 450;
  const step = (t) => {
    const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
    jobs.forEach(([b, n, f]) => { b.textContent = f(n * e); });
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function cards(box, defs) {
  box.textContent = "";
  const out = {};
  defs.forEach(([key, title], i) => {
    const c = el("div", "stat rise");
    c.style.animationDelay = i * 30 + "ms";
    c.append(el("span", null, title), el("b", null, "–"), el("small"));
    box.appendChild(c);
    out[key] = c;
  });
  return out;
}

// --------------------------------------------------------------- charts
// One small drawing function per chart kind; all CSS/SVG, animated with
// transforms and opacity only (no layout work per frame).
function plot(box, spec) {
  box.textContent = "";
  if (spec.empty) { box.appendChild(el("p", "muted chart-empty", spec.empty)); return; }
  if (spec.kind === "bars") {
    const max = Math.max(...spec.values, 1e-9);
    const chart = el("div", "chart");
    chart.style.gridTemplateColumns = `repeat(${spec.values.length}, 1fr)`;
    const every = Math.ceil(spec.values.length / 12);
    spec.values.forEach((v, i) => {
      const col = el("div", "col");
      col.title = `${spec.tips[i]}: ${spec.fmt(v)}`;
      const b = el("div", "b");
      b.style.height = Math.max(v > 0 ? 2 : 0, (v / max) * 100) + "%";
      b.style.background = spec.color;
      b.style.animationDelay = Math.min(i * 12, 400) + "ms";
      const l = el("small", null, i % every === 0 ? spec.labels[i] : "");
      col.append(b, l);
      chart.appendChild(col);
    });
    box.append(chart, el("p", "muted chart-sum", spec.sum || ""));
  } else if (spec.kind === "line") {
    const w = 300, h = 120, n = spec.values.length, max = Math.max(...spec.values, 1e-9);
    const pts = spec.values.map((v, i) => [n > 1 ? (i / (n - 1)) * w : w / 2, h - (v / max) * (h - 6) - 3]);
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.setAttribute("class", "line");
    const d = pts.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
    const area = document.createElementNS(svg.namespaceURI, "path");
    area.setAttribute("d", d + ` L${w} ${h} L0 ${h} Z`);
    area.setAttribute("fill", spec.color); area.setAttribute("class", "area");
    const line = document.createElementNS(svg.namespaceURI, "path");
    line.setAttribute("d", d); line.setAttribute("stroke", spec.color); line.setAttribute("class", "stroke");
    line.setAttribute("pathLength", "1");
    svg.append(area, line);
    box.append(svg, el("p", "muted chart-sum", `${spec.labels[0] || ""} – ${spec.labels[n - 1] || ""}: ${spec.fmt(spec.values[n - 1] || 0)}`));
  } else if (spec.kind === "heat") {
    const max = Math.max(...spec.matrix.flat(), 1e-9);
    const g = el("div", "heat");
    g.appendChild(el("i"));
    for (let hr = 0; hr < 24; hr++) g.appendChild(el("small", null, hr % 3 === 0 ? String(hr).padStart(2, "0") : ""));
    spec.matrix.forEach((row, r) => {
      g.appendChild(el("small", null, WD[r]));
      row.forEach((v, hr) => {
        const c = el("b");
        c.style.opacity = v ? 0.15 + 0.85 * (v / max) : 0.06;
        c.style.background = spec.color;
        c.title = `${WD[r]} ${String(hr).padStart(2, "0")}:00: ${spec.fmt(v)}`;
        c.style.animationDelay = (r * 24 + hr) * 2 + "ms";
        g.appendChild(c);
      });
    });
    box.appendChild(g);
  } else if (spec.kind === "donut") {
    const total = spec.parts.reduce((a, p) => a + p[1], 0);
    const wrap = el("div", "donut");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 42 42");
    let at = 0;
    spec.parts.forEach(([, v, color]) => {
      if (v <= 0) return;
      const c = document.createElementNS(svg.namespaceURI, "circle");
      c.setAttribute("cx", 21); c.setAttribute("cy", 21); c.setAttribute("r", 15.915);
      c.setAttribute("stroke", color); c.setAttribute("pathLength", "100");
      c.style.strokeDasharray = `${(v / total) * 100} ${100 - (v / total) * 100}`;
      c.style.strokeDashoffset = String(25 - at);
      at += (v / total) * 100;
      svg.appendChild(c);
    });
    const mid = el("div", "donut-mid");
    mid.append(el("b", null, money(total)), el("small", null, "per run hour"));
    wrap.append(svg, mid);
    const legend = el("ul", "legend");
    spec.parts.forEach(([name, v, color]) => {
      const li = el("li");
      const dot = el("i"); dot.style.background = color;
      li.append(dot, el("span", null, name), el("b", null, money(v)));
      legend.appendChild(li);
    });
    box.append(wrap, legend);
  }
}

// The chart for a chart key and a range (days, 0 = all), as run time or cost
function chartSpec(key, days, asMoney) {
  const r = rate(), scale = asMoney ? r / 3600 : 1;
  const fmt = asMoney ? money : human;
  const color = asMoney ? "var(--amber)" : "var(--accent)";
  if (asMoney && r <= 0) return { empty: "Enter your machine costs in Beacon (Statistics › Costs) to see costs." };
  if (key === "parts") return { kind: "donut", parts: stats.parts };
  const start = startOf(days), today = todayUTC();
  const rows = inRange(stats.days, days);
  if (key === "hours" || key === "weekdays" || key === "heat") {
    const m = WD.map(() => new Array(24).fill(0));
    rows.forEach((r2) => { if (r2[3]) r2[3].forEach((v, hr) => { m[wdIndex(dayOf(r2[0]))][hr] += v * scale; }); });
    if (!m.flat().some(Boolean)) return { empty: "No run time recorded in this range yet." };
    if (key === "heat") return { kind: "heat", matrix: m, color, fmt };
    const vals = key === "hours" ? [...Array(24).keys()].map((hr) => m.reduce((a, row) => a + row[hr], 0))
                                 : m.map((row) => row.reduce((a, v) => a + v, 0));
    const labels = key === "hours" ? [...Array(24).keys()].map((h) => String(h).padStart(2, "0")) : WD;
    const tips = key === "hours" ? labels.map((h) => `${h}:00`) : ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];
    return { kind: "bars", values: vals, labels, tips, color, fmt, sum: `Total ${fmt(vals.reduce((a, v) => a + v, 0))}` };
  }
  // per day / week / month, cumulative, jobs per day
  const byDay = new Map(stats.days.map((r2) => [r2[0], r2]));
  const group = key === "week" ? "week" : key === "month" ? "month" : "day";
  const keyOf = (d) => group === "week" ? iso(addDays(d, -wdIndex(d))) : group === "month" ? iso(d).slice(0, 8) + "01" : iso(d);
  const keys = [], totals = new Map();
  for (let d = start; d <= today; d = addDays(d, 1)) {
    const k = keyOf(d);
    if (!totals.has(k)) { keys.push(k); totals.set(k, 0); }
    const r2 = byDay.get(iso(d));
    if (r2) totals.set(k, totals.get(k) + (key === "jobs" ? r2[2] : r2[1] * scale));
  }
  let vals = keys.map((k) => totals.get(k));
  const label = (k) => { const d = dayOf(k); return group === "month" ? `${MON[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}` : `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };
  const labels = keys.map(label);
  const tips = keys.map((k) => group === "week" ? "Week of " + label(k) : label(k));
  if (key === "cum") {
    let acc = stats.days.filter((r2) => r2[0] < iso(start)).reduce((a, r2) => a + r2[1] * scale, 0);
    vals = vals.map((v) => (acc += v));
    if (!vals.some(Boolean)) return { empty: "No run time recorded in this range yet." };
    return { kind: "line", values: vals, labels, color, fmt };
  }
  if (!vals.some(Boolean)) return { empty: key === "jobs" ? "No jobs in this range yet." : "No run time recorded in this range yet." };
  const jf = (v) => plural(Math.round(v), "job");
  return { kind: "bars", values: vals, labels, tips, color, fmt: key === "jobs" ? jf : fmt,
           sum: `Total ${key === "jobs" ? jf(vals.reduce((a, v) => a + v, 0)) : fmt(vals.reduce((a, v) => a + v, 0))}` };
}

function chartControls(prefix, charts, asMoney) {
  const box = $(prefix + "-ctl");
  if (!box.childElementCount) {
    const pick = el("select"); pick.id = prefix + "-chart";
    Object.entries(charts).forEach(([k, v]) => pick.appendChild(new Option(v, k)));
    const range = el("select"); range.id = prefix + "-range";
    RANGES.forEach(([k, v]) => range.appendChild(new Option(v, k)));
    range.value = "30";
    try {
      const saved = JSON.parse(localStorage.getItem("beacon-chart-" + prefix) || "{}");
      if (saved.c && charts[saved.c]) pick.value = saved.c;
      if (RANGES.some(([k]) => k === saved.r)) range.value = saved.r;
    } catch (e) {}
    const redraw = () => {
      try { localStorage.setItem("beacon-chart-" + prefix, JSON.stringify({ c: pick.value, r: range.value })); } catch (e) {}
      range.disabled = pick.value === "parts";
      plot($(prefix + "-plot"), chartSpec(pick.value, +range.value, asMoney));
    };
    pick.onchange = range.onchange = redraw;
    box.append(pick, range);
  }
  const pick = $(prefix + "-chart"), range = $(prefix + "-range");
  range.disabled = pick.value === "parts";
  plot($(prefix + "-plot"), chartSpec(pick.value, +range.value, asMoney));
}

// ------------------------------------------------------------- sections
const SECTIONS = {
  usage() {
    const c = cards($("u-cards"), [["total", "Total run time"], ["session", "This session"],
      ["today", "Today"], ["week", "Last 7 days"], ["month", "Last 30 days"], ["jobs", "Jobs"],
      ["longest", "Longest job"], ["busiest", "Busiest hour"], ["util", "Use (7 days)"], ["goal", "Weekly goal"]]);
    const total = runSince(0), jobs = stats.jobs;
    setCard(c.total, human(total), stats.days.length ? "Since " + dayOf(stats.days[0][0]).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "No jobs yet", total, human);
    setCard(c.session, human(stats.session), "Beacon open " + human(stats.session_open), stats.session, human);
    [["today", 1], ["week", 7], ["month", 30]].forEach(([k, d]) => setCard(c[k], human(runSince(d)), plural(jobsSince(d), "job"), runSince(d), human));
    const n = stats.days.reduce((a, r) => a + r[2], 0);
    setCard(c.jobs, String(n), n ? "Average " + human(total / Math.max(1, n)) : "None yet", n, (v) => String(Math.round(v)));
    if (jobs.length) {
      const l = jobs.reduce((a, j) => (j.run > a.run ? j : a));
      setCard(c.longest, human(l.run), new Date(l.start * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }), l.run, human);
      const hrs = new Array(24).fill(0);
      stats.days.forEach((r) => r[3] && r[3].forEach((v, h) => { hrs[h] += v; }));
      const h = hrs.indexOf(Math.max(...hrs));
      setCard(c.busiest, String(h).padStart(2, "0") + ":00", human(hrs[h]) + " in total");
    } else { setCard(c.longest, "–", ""); setCard(c.busiest, "–", ""); }
    if (stats.util_open) setCard(c.util, Math.round(runSince(7) / stats.util_open * 100) + "%", "of " + human(stats.util_open) + " opening hours");
    else setCard(c.util, "–", "Set opening hours in Beacon");
    if (stats.goal_h) setCard(c.goal, Math.round(stats.week_run / 36 / stats.goal_h) + "%", `${(stats.week_run / 3600).toFixed(1)} of ${stats.goal_h} h this week`);
    else setCard(c.goal, human(stats.week_run), "this week · no goal set");
    chartControls("u", USAGE_CHARTS, false);
  },
  costs() {
    const c = cards($("c-cards"), [["rate", "Cost per run hour"], ["total", "Total cost"], ["session", "This session"],
      ["month", "Last 30 days"], ["avg", "Average per job"], ["last", "Last job"]]);
    const r = rate(), ps = r / 3600, total = runSince(0), n = stats.days.reduce((a, x) => a + x[2], 0);
    setCard(c.rate, money(r), "per hour of running", r, money);
    setCard(c.total, money(total * ps), human(total) + " run time", total * ps, money);
    setCard(c.session, money(stats.session * ps), human(stats.session) + " run time", stats.session * ps, money);
    setCard(c.month, money(runSince(30) * ps), human(runSince(30)), runSince(30) * ps, money);
    setCard(c.avg, money(n ? total / n * ps : 0), "over " + plural(n, "job"));
    const last = stats.jobs[stats.jobs.length - 1];
    setCard(c.last, last ? money(last.run * ps) : "–", last ? (stats.in_job ? "Job in progress · " : "") + human(last.run) : "");
    chartControls("c", COST_CHARTS, true);
  },
  jobs() {
    const q = ($("j-search").value || "").trim().toLowerCase();
    const list = $("j-list"), ps = rate() / 3600;
    const all = stats.jobs.slice().reverse().filter((j) => !q || [j.name, j.client, j.material].join(" ").toLowerCase().includes(q));
    const shown = all.slice(0, jobsShown);
    list.textContent = "";
    if (!all.length) list.appendChild(el("li", "empty", q ? "No jobs match." : "No jobs yet."));
    shown.forEach((j, i) => {
      const li = el("li", i < 20 ? "rise" : "");
      li.style.animationDelay = Math.min(i * 15, 300) + "ms";
      const left = el("div"); left.style.minWidth = "0";
      const when = new Date(j.start * 1000);
      left.append(el("div", "name", j.name || "Job"),
        el("div", "meta", [when.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + " " +
          when.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }), j.client, j.material].filter(Boolean).join(" · ")));
      const right = el("div", "run");
      right.append(el("div", null, human(j.run)), el("small", null, ps > 0 ? money(j.run * ps) : ""));
      li.append(left, right);
      list.appendChild(li);
    });
    $("j-more").hidden = all.length <= jobsShown;
    $("j-count").textContent = q ? `${all.length} of ${stats.jobs.length} jobs` : `${stats.jobs.length} jobs (the last 500)`;
  },
  customers() {
    const pick = $("m-month"), months = [...new Set(stats.jobs.map((j) => { const d = new Date(j.start * 1000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; }))].sort().reverse();
    const want = pick.value;
    pick.textContent = "";
    pick.appendChild(new Option("All time", ""));
    months.forEach((m) => { const [y, mo] = m.split("-"); pick.appendChild(new Option(`${MON[+mo - 1]} ${y}`, m)); });
    pick.value = months.includes(want) ? want : (want === "" ? "" : months[0] || "");
    const sel = pick.value;
    const jobs = stats.jobs.filter((j) => { if (!sel) return true; const d = new Date(j.start * 1000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}` === sel; });
    const ps = rate() / 3600, total = jobs.reduce((a, j) => a + j.run, 0);
    const c = cards($("m-cards"), [["run", "Run time"], ["jobs", "Jobs"], ["cost", "Cost"], ["days", "Active days"]]);
    setCard(c.run, human(total), pick.options[pick.selectedIndex] ? pick.options[pick.selectedIndex].text : "", total, human);
    setCard(c.jobs, String(jobs.length), "", jobs.length, (v) => String(Math.round(v)));
    setCard(c.cost, money(total * ps), "at your cost rate", total * ps, money);
    const days = new Set(jobs.map((j) => new Date(j.start * 1000).toDateString())).size;
    setCard(c.days, String(days), "days the laser ran", days, (v) => String(Math.round(v)));
    [["client", "m-clients"], ["material", "m-materials"]].forEach(([k, id]) => {
      const g = new Map();
      jobs.forEach((j) => { const key = j[k] || "(none)"; const x = g.get(key) || [0, 0]; x[0]++; x[1] += j.run; g.set(key, x); });
      const rows = [...g.entries()].sort((a, b) => b[1][1] - a[1][1]);
      const max = Math.max(...rows.map((r) => r[1][1]), 1);
      const ul = $(id); ul.textContent = "";
      if (!rows.length) ul.appendChild(el("li", "empty", "Nothing in this period."));
      rows.forEach(([name, [n, run]], i) => {
        const li = el("li", "grp rise"); li.style.animationDelay = i * 25 + "ms";
        const bar = el("i"); bar.style.transform = `scaleX(${run / max})`;
        li.append(bar, el("span", null, name), el("small", null, `${plural(n, "job")} · ${human(run)}${ps > 0 ? " · " + money(run * ps) : ""}`));
        ul.appendChild(li);
      });
    });
  },
  quote() {
    const box = $("q-inputs");
    if (!box.childElementCount) {
      const cur = stats.currency || "$";
      [["minutes", "Laser time per piece", "min"], ["qty", "Quantity", "pcs"], ["material", "Material per piece", cur],
       ["setup", "Setup / design", cur], ["margin", "Markup", "%"]].forEach(([k, label, unit]) => {
        const f = el("label", "field");
        const t = el("span", null, label + " "); t.appendChild(el("small", null, unit));
        const inp = el("input"); inp.type = "number"; inp.min = "0"; inp.step = "any"; inp.inputMode = "decimal";
        inp.id = "q-" + k; inp.value = stats.quote[k];
        inp.oninput = () => SECTIONS.quote();
        f.append(t, inp); box.appendChild(f);
      });
    }
    const v = (k) => Math.max(0, parseFloat($("q-" + k).value) || 0);
    const r = rate(), qty = Math.max(1, Math.round(v("qty"))), secs = v("minutes") * 60 * qty;
    const machine = secs / 3600 * r, material = v("material") * qty, cost = machine + material + v("setup");
    const price = cost * (1 + v("margin") / 100);
    const c = cards($("q-cards"), [["time", "Machine time"], ["machine", "Machine cost"], ["material", "Material"],
      ["cost", "Your cost"], ["price", "Quote price"], ["each", "Price per piece"]]);
    setCard(c.time, human(secs), `${qty} × ${v("minutes")} min`);
    setCard(c.machine, money(machine), money(r) + " per hour");
    setCard(c.material, money(material), "+ setup " + money(v("setup")));
    setCard(c.cost, money(cost), "machine + material + setup");
    setCard(c.price, money(price), `with ${v("margin")}% markup`);
    setCard(c.each, money(price / qty), "profit " + money(price - cost));
    $("q-note").textContent = r > 0 ? "Only on this device: changing numbers here doesn't change Beacon." :
      "Enter your machine costs in Beacon (Statistics › Costs) so laser time is priced in.";
    countJobs = [];
  },
  maint() {
    $("mt-total").textContent = `Laser hours in total: ${stats.total_h.toFixed(1)} h`;
    const ul = $("mt-list"); ul.textContent = "";
    if (!stats.maint.length) ul.appendChild(el("li", "empty", "No maintenance tasks. Add them in Beacon (Statistics › Maintenance)."));
    stats.maint.forEach((t, i) => {
      const frac = t.every ? Math.min(1, t.used / t.every) : 0, due = t.every && t.used >= t.every;
      const li = el("li", "mt rise" + (due ? " due" : frac > 0.8 ? " soon" : ""));
      li.style.animationDelay = i * 40 + "ms";
      const bar = el("div", "mt-bar"), fill = el("i"); fill.style.transform = `scaleX(${frac})`;
      bar.appendChild(fill);
      li.append(el("b", null, t.name), bar, el("small", null, due ? `Due now · ${t.used.toFixed(1)} h since last done`
        : `${t.used.toFixed(1)} of ${t.every} h · due in ${(t.every - t.used).toFixed(1)} h`));
      ul.appendChild(li);
    });
  },
};
let jobsShown = 60;

function renderStats() {
  if (!stats || $("tab-stats").hidden) return;
  countJobs = [];
  SECTIONS[sub]();
  runCounts();
}

async function loadStats(again) {
  let r;
  try { r = await api("/api/stats"); } catch (e) { return; }
  if (r.status === 401) return showLogin("");
  if (!r.data || !r.data.days) {                // Beacon is gathering them: ask again shortly
    if (!again) setTimeout(() => loadStats(true), 1500);
    $("st-wait").hidden = false;
    return;
  }
  $("st-wait").hidden = true;
  const first = !stats;
  stats = r.data;
  // Redraw on a refresh only where it doesn't disturb typing
  if (first || sub !== "quote") renderStats();
}

document.querySelectorAll("[data-sub]").forEach((b) => b.addEventListener("click", () => {
  sub = b.dataset.sub;
  document.querySelectorAll("[data-sub]").forEach((x) => x.classList.toggle("on", x === b));
  document.querySelectorAll(".sub-page").forEach((p) => { p.hidden = p.id !== "sub-" + sub; });
  jobsShown = 60;
  renderStats();
}));
$("j-search").addEventListener("input", () => { jobsShown = 60; if (stats) SECTIONS.jobs(); });
$("j-more").addEventListener("click", () => { jobsShown += 100; SECTIONS.jobs(); });
$("m-month").addEventListener("change", () => SECTIONS.customers());

// ------------------------------------------------------------- conveyor
let convKey = "";
function renderConveyor(cv) {
  const box = $("conveyor");
  box.hidden = !cv;
  if (!cv) return;
  const key = JSON.stringify(cv);
  if (key === convKey) return;
  convKey = key;
  const st = !cv.connected ? ["Not connected", ""] : cv.estop ? ["E-stop open", "bad"]
    : cv.running ? [`Running · ${cv.speed}/s`, "ok"] : cv.stopping ? ["Stopping…", ""] : ["Stopped", ""];
  $("cv-state").textContent = st[0];
  $("cv-state").className = "cv-state " + st[1];
  const run = $("cv-run");
  run.textContent = cv.running ? "Stop" : "Run";
  run.classList.toggle("stop", cv.running);
  run.disabled = !cv.connected || (cv.estop && !cv.running);
  $("cv-speed").textContent = cv.speed + "/s";
  $("cv-dir").textContent = cv.dir ? "→" : "←";
  $("cv-dir").disabled = cv.moving;
  box.classList.toggle("moving", cv.moving);
  box.classList.toggle("rev", !cv.dir);
}
async function conveyor(action, btn) {
  if (btn) btn.disabled = true;
  try { await api("/api/conveyor", { action }); } catch (e) {}
  convKey = "";
  if (btn) setTimeout(() => { btn.disabled = false; }, 400);
  refresh();
}
$("cv-run").addEventListener("click", (e) => {
  const stopping = e.currentTarget.classList.contains("stop");
  if (!stopping && !confirm("Start the conveyor? Make sure nobody is at the belt.")) return;
  conveyor("toggle", e.currentTarget);
});
$("cv-slower").addEventListener("click", (e) => conveyor("slower", e.currentTarget));
$("cv-faster").addEventListener("click", (e) => conveyor("faster", e.currentTarget));
$("cv-dir").addEventListener("click", (e) => conveyor("flip", e.currentTarget));
