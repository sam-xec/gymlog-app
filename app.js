/* Gym Log — local-first training and body tracker.
   All data lives on this device (IndexedDB). Export/Import gives a JSON backup.
   Google Drive sync is planned as a later phase (see README). */
"use strict";

/* ================= utils ================= */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const iso = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const parseISO = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
const todayISO = () => iso(new Date());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monday = d => addDays(d, -((d.getDay() + 6) % 7));
const daysBetween = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 864e5);
const fmtDay = k => parseISO(k).toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short" });
const fmtShort = d => d.toLocaleDateString("en-IE", { day: "numeric", month: "short" });
const n2 = v => String(Math.round(v * 100) / 100);
const r1 = v => Math.round(v * 10) / 10;
const num = v => { const x = parseFloat(String(v).replace(",", ".")); return isFinite(x) ? x : NaN; };
const uid = p => p + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const clone = o => JSON.parse(JSON.stringify(o));
const mmss = s => { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
/* Session clock: counts from the first logged set (draft.startedAt). Wall-clock based, so it survives app restarts. */
const elapsedTxt = () => { const st = S.draft && S.draft.startedAt; if (!st) return "0:00"; const s = Math.max(0, Math.floor((Date.now() - st) / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), p = String(s % 60).padStart(2, "0"); return h ? h + ":" + String(m).padStart(2, "0") + ":" + p : m + ":" + p; };
function tickClock() { const c = $("#sb-clock"); if (c) c.textContent = elapsedTxt(); }
const restLabel = s => s >= 60 ? (s % 60 ? mmss(s) : s / 60 + " min") : s + " s";
const ago = k => { const d = daysBetween(k, todayISO()); return d <= 0 ? "today" : d === 1 ? "yesterday" : d < 14 ? d + " days ago" : fmtDay(k); };

/* ================= storage ================= */
const DEMO = new URLSearchParams(location.search).has("demo") || location.hash === "#demo";
const STORES = ["sessions", "weights", "meta"];
const KEYS = { sessions: "id", weights: "date" };

function idbStore() {
  let db;
  const open = () => new Promise((res, rej) => {
    const r = indexedDB.open("gymlog", 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains("sessions")) d.createObjectStore("sessions", { keyPath: "id" });
      if (!d.objectStoreNames.contains("weights")) d.createObjectStore("weights", { keyPath: "date" });
      if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta");
    };
    r.onsuccess = () => { db = r.result; res(); };
    r.onerror = () => rej(r.error);
  });
  const tx = (store, mode, fn) => new Promise((res, rej) => {
    const t = db.transaction(store, mode), s = t.objectStore(store); let out;
    const rq = fn(s); if (rq) rq.onsuccess = () => { out = rq.result; };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
  return {
    kind: "idb", open,
    all: st => tx(st, "readonly", s => s.getAll()),
    get: (st, k) => tx(st, "readonly", s => s.get(k)),
    put: (st, v, k) => tx(st, "readwrite", s => (k === undefined ? s.put(v) : s.put(v, k))),
    del: (st, k) => tx(st, "readwrite", s => s.delete(k)),
    clear: st => tx(st, "readwrite", s => s.clear()),
  };
}
/* Fallback (and demo mode): same interface over localStorage or memory. */
function kvStore(persist) {
  const mem = {};
  const load = st => { if (!mem[st]) { let v = {}; if (persist) try { v = JSON.parse(localStorage.getItem("gl-" + st) || "{}"); } catch (e) {} mem[st] = v; } return mem[st]; };
  const save = st => { if (persist) try { localStorage.setItem("gl-" + st, JSON.stringify(mem[st])); } catch (e) { toast("Storage is full. Export a backup."); } };
  return {
    kind: persist ? "local" : "memory", open: async () => {},
    all: async st => Object.values(load(st)),
    get: async (st, k) => load(st)[k],
    put: async (st, v, k) => { load(st)[k ?? v[KEYS[st]]] = clone(v); save(st); },
    del: async (st, k) => { delete load(st)[k]; save(st); },
    clear: async st => { mem[st] = {}; save(st); },
  };
}
let DB;
async function openStorage() {
  if (DEMO) { DB = kvStore(false); return; }
  try { DB = idbStore(); await DB.open(); }
  catch (e) { DB = kvStore(true); }
  try { navigator.storage?.persist?.(); } catch (e) {}
}

/* ================= default plan ================= */
const TYPES = {
  ua: { name: "Upper A", sub: "Strength", short: "UA", color: "var(--c-ua)" },
  la: { name: "Lower A", sub: "Squat & hamstrings", short: "LA", color: "var(--c-la)" },
  ub: { name: "Upper B", sub: "Size & shoulders", short: "UB", color: "var(--c-ub)" },
  lb: { name: "Lower B", sub: "Glutes & deadlift", short: "LB", color: "var(--c-lb)" },
};
const ORDER = ["ua", "la", "ub", "lb"];
// kind: w = weight × reps · bw = bodyweight (+ added kg) × reps · dist = weight × metres
const X = (id, options, sets, lo, hi, rest, extra = {}) => ({ id, options, sets, lo, hi, rest, kind: "w", inc: 2.5, ...extra });
const DEFAULT_PLAN = {
  ua: [
    X("ua-pull", ["Pull-ups", "Band-assisted pull-ups", "Pull-up negatives"], 4, 3, 8, 150, { kind: "bw", note: "Top priority. Follow the pull-up stages." }),
    X("ua-bench", ["Barbell bench press", "Dumbbell bench press"], 4, 5, 6, 150),
    X("ua-row", ["Barbell row", "Chest-supported row"], 3, 6, 8, 120, { note: "Elbows to hips, squeeze at the top." }),
    X("ua-ohp", ["Seated DB shoulder press", "Machine shoulder press"], 3, 8, 10, 120),
    X("ua-lat", ["DB lateral raise", "Cable lateral raise"], 3, 12, 15, 60, { inc: 1, note: "Out to the walls, slightly in front." }),
    X("ua-curl", ["EZ-bar curl", "Cable curl"], 3, 10, 12, 60, { group: "A" }),
    X("ua-push", ["Triceps pushdown"], 3, 10, 12, 60, { group: "A" }),
    X("ua-core", ["Ab wheel rollout", "Plank"], 3, 8, 12, 60, { kind: "bw", note: "Brace hard. Kneeling is fine." }),
  ],
  la: [
    X("la-squat", ["Back squat", "Heel-elevated squat"], 4, 5, 6, 150, { inc: 5 }),
    X("la-rdl", ["Romanian deadlift"], 3, 8, 8, 120, { inc: 5, note: "Hips back, feel the stretch." }),
    X("la-bss", ["Bulgarian split squat"], 3, 8, 10, 90, { note: "Reps per leg. Lean forward for glutes." }),
    X("la-curl", ["Leg curl"], 3, 10, 12, 60),
    X("la-calf", ["Standing calf raise"], 3, 10, 15, 60, { inc: 5 }),
    X("la-core", ["Hanging knee raise"], 3, 10, 15, 60, { kind: "bw" }),
  ],
  ub: [
    X("ub-pd", ["Lat pulldown (neutral)", "Assisted pull-up machine"], 3, 8, 10, 120, { note: "Builds pull-up strength." }),
    X("ub-incline", ["Incline DB press", "Incline machine press"], 4, 8, 10, 120, { inc: 2 }),
    X("ub-row", ["Seated cable row"], 3, 10, 12, 90),
    X("ub-lat", ["Cable lateral raise", "DB lateral raise"], 4, 12, 20, 60, { inc: 1, note: "Extra shoulder width work." }),
    X("ub-fly", ["Pec deck", "Cable fly"], 3, 10, 15, 60),
    X("ub-face", ["Face pull"], 3, 15, 15, 60, { note: "Rear delts and posture." }),
    X("ub-curl", ["Incline DB curl"], 3, 10, 12, 60, { inc: 1, group: "B" }),
    X("ub-ext", ["Overhead triceps extension"], 3, 10, 12, 60, { group: "B" }),
    X("ub-core", ["Pallof press", "Landmine rotation"], 3, 10, 12, 60, { note: "Reps per side." }),
  ],
  lb: [
    X("lb-dl", ["Deadlift", "Trap bar deadlift"], 3, 4, 5, 180, { inc: 5, note: "Heaviest lift. Stop 1–2 reps short." }),
    X("lb-thrust", ["Barbell hip thrust"], 4, 8, 10, 120, { inc: 5, note: "Pause 1 s at the top." }),
    X("lb-press", ["Leg press (feet high)"], 3, 10, 12, 90, { inc: 10 }),
    X("lb-nordic", ["Nordic curl negatives"], 3, 3, 5, 90, { kind: "bw", note: "Lower over 3–5 s." }),
    X("lb-glute", ["Cable kickback", "Hip abduction machine"], 3, 12, 15, 60),
    X("lb-carry", ["Farmer's carry"], 3, 30, 40, 90, { kind: "dist", inc: 2, note: "Weight per hand." }),
    X("lb-core", ["Cable crunch"], 3, 12, 15, 60),
  ],
};
const DEFAULT_SETTINGS = { name: "", goalKg: 79, rate: 0.5, weeklyTarget: 4, sound: true, vibrate: true };

/* ================= state ================= */
const S = {
  loaded: false, sessions: [], weights: [], plan: null, settings: { ...DEFAULT_SETTINGS }, draft: null,
  tab: "today", month: null, open: new Set(), arm: null, liftEx: null, planOpen: null, editWeight: false,
};

async function loadAll() {
  const [sessions, weights, plan, settings, draft] = await Promise.all([
    DB.all("sessions"), DB.all("weights"), DB.get("meta", "plan"), DB.get("meta", "settings"), DB.get("meta", "draft"),
  ]);
  S.sessions = (sessions || []).sort((a, b) => b.ts - a.ts);
  S.weights = (weights || []).sort((a, b) => (a.date < b.date ? -1 : 1));
  S.plan = normPlan(plan) || clone(DEFAULT_PLAN);
  S.settings = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  S.draft = draft || null;
}
function normPlan(p) {
  if (!p || typeof p !== "object") return null;
  const out = {};
  for (const t of ORDER) out[t] = Array.isArray(p[t]) ? p[t].filter(x => x && x.id && Array.isArray(x.options) && x.options.length) : clone(DEFAULT_PLAN[t]);
  return out;
}
let draftT;
function saveDraft() { clearTimeout(draftT); draftT = setTimeout(() => DB.put("meta", S.draft, "draft").catch(() => {}), 250); }
const savePlan = () => { markDirty(); return DB.put("meta", S.plan, "plan"); };
const saveSettings = () => { markDirty(); return DB.put("meta", S.settings, "settings"); };

/* ================= derived ================= */
const allSlots = () => ORDER.flatMap(t => S.plan[t].map(s => ({ ...s, type: t })));
const slotByEx = ex => allSlots().find(s => s.options.includes(ex));
const latestKg = () => S.weights.length ? S.weights[S.weights.length - 1].kg : 80;
// One comparable number per set: estimated 1-rep max (Epley); bodyweight moves include your bodyweight.
function score(kind, w, r) {
  w = +w || 0; r = +r || 0; if (r <= 0) return 0;
  if (kind === "dist") return w * r;
  if (kind === "bw") return (latestKg() + w) * (1 + r / 30);
  return w > 0 ? w * (1 + r / 30) : r;
}
function history(ex, beforeTs = Infinity) {
  const out = [];
  for (const s of S.sessions) { if (s.ts >= beforeTs) continue; for (const e of s.exercises || []) if (e.ex === ex) out.push({ ts: s.ts, date: s.date, sets: e.sets, kind: e.kind }); }
  return out; // newest first
}
function bestScore(ex, kind, beforeTs) {
  let b = 0; for (const h of history(ex, beforeTs)) for (const st of h.sets) b = Math.max(b, score(kind, st.w, st.r)); return b;
}
function lastSlotEx(slot) {
  for (const s of S.sessions) for (const e of s.exercises || []) if (e.slot === slot.id && slot.options.includes(e.ex)) return e.ex;
  return slot.options[0];
}
function nextType() { const l = S.sessions[0]; return l ? ORDER[(ORDER.indexOf(l.type) + 1) % 4] || "ua" : "ua"; }
function daysSinceLast() { return S.sessions.length ? daysBetween(S.sessions[0].date, todayISO()) : null; }
function weekCount(off = 0) {
  const m = iso(addDays(monday(new Date()), -7 * off)), e = iso(addDays(parseISO(m), 6));
  return S.sessions.filter(s => s.date >= m && s.date <= e).length;
}
function weekStreak() {
  const need = Math.min(3, S.settings.weeklyTarget); let n = 0, off = weekCount(0) >= need ? 0 : 1;
  while (weekCount(off) >= need) { n++; off++; }
  return n;
}
function sessionVolume(s) { let v = 0; for (const e of s.exercises) if (e.kind !== "dist") for (const st of e.sets) v += (+st.w || 0) * (+st.r || 0); return v; }
function sessionPRs(s) {
  const out = [];
  for (const e of s.exercises) {
    const prev = bestScore(e.ex, e.kind, s.ts); if (!prev) continue;
    const top = Math.max(...e.sets.map(st => score(e.kind, st.w, st.r)));
    if (top > prev + 1e-6) out.push(e.ex);
  }
  return out;
}
/* Weekly weight averages, Monday–Sunday. Newest first. */
function weeklyWeights() {
  const m = new Map();
  for (const w of S.weights) { const k = iso(monday(parseISO(w.date))); const o = m.get(k) || { week: k, sum: 0, n: 0 }; o.sum += w.kg; o.n++; m.set(k, o); }
  const arr = [...m.values()].sort((a, b) => (a.week < b.week ? -1 : 1)).map(o => ({ ...o, avg: o.sum / o.n }));
  arr.forEach((o, i) => { o.change = i ? o.avg - arr[i - 1].avg : null; });
  return arr.reverse();
}
function rateStatus(ch) {
  const t = S.settings.rate || 0.5;
  if (ch == null) return { cls: "base", txt: "First week" };
  if (ch <= -t * 2) return { cls: "warn", txt: "Too fast" };
  if (ch <= -t * 0.5) return { cls: "good", txt: "On track" };
  if (ch <= 0.1) return { cls: "slow", txt: "Slow" };
  return { cls: "bad", txt: "Up" };
}

/* ================= draft (today's session) ================= */
const newDraft = type => ({ type, startedAt: null, entries: {}, notes: "" });
function ensureDraft() { if (!S.draft || !TYPES[S.draft.type]) S.draft = newDraft(nextType()); }
function entryFor(slot) {
  let e = S.draft.entries[slot.id];
  if (!e || !slot.options.includes(e.ex)) e = S.draft.entries[slot.id] = { ex: lastSlotEx(slot), sets: Array.from({ length: slot.sets }, () => ({ w: "", r: "", done: false })) };
  return e;
}
function hintFor(slot, ex) {
  const last = history(ex)[0]; if (!last || !last.sets.length) return null;
  const top = last.sets.slice(0, slot.sets);
  const allTop = top.length >= Math.min(slot.sets, 3) && top.every(s => +s.r >= slot.hi);
  if (allTop) {
    if (slot.kind === "bw" && !(+top[0].w > 0)) return { up: true, add: 0, txt: `You hit ${top.length} × ${slot.hi} last time. Add a rep, or strap on 2.5 kg.` };
    const w = (+top[0].w || 0) + slot.inc;
    return { up: true, add: slot.inc, txt: `You hit ${top.length} × ${slot.hi} last time. Go ${n2(w)} kg today.` };
  }
  if (top.some(s => +s.r < slot.lo)) return { up: false, add: 0, txt: `Below ${slot.lo} reps last time. Same weight, chase the reps.` };
  return null;
}
function placeholders(slot, ex, i) {
  // 1) carry over the set above from today's session, 2) else last session, 3) else the target
  const cur = S.draft?.entries[slot.id];
  if (cur && cur.ex === ex) for (let k = i - 1; k >= 0; k--) { const p = cur.sets[k]; if (p.done || p.w !== "" || p.r !== "") return { w: p.w, r: p.r || String(slot.lo) }; }
  const last = history(ex)[0], h = hintFor(slot, ex);
  if (!last) return { w: "", r: String(slot.lo) };
  const ls = last.sets[i] || last.sets[last.sets.length - 1];
  const w = (+ls.w || 0) + (h ? h.add : 0);
  return { w: n2(w), r: String(h && h.add ? slot.lo : ls.r) };
}
function pullupStage(ex) {
  const last = history(ex)[0];
  const best = last ? Math.max(...last.sets.map(s => +s.r || 0)) : 0;
  const added = last ? Math.max(...last.sets.map(s => +s.w || 0)) : 0;
  if (added > 0 || (last && last.sets.length >= 3 && last.sets.slice(0, 3).every(s => +s.r >= 8))) return { n: 4, txt: "Stage 4 · weighted: 4 × 5–6 with added kg" };
  if (best >= 5) return { n: 3, txt: "Stage 3 · 4 sets of max − 1, add a rep a week" };
  if (best >= 1) return { n: 2, txt: "Stage 2 · 5 sets of max − 1, then 2 sets of negatives" };
  return { n: 1, txt: "Stage 1 · negatives (3–5 s down) + band-assisted" };
}
function draftProgress() {
  const slots = S.plan[S.draft.type] || []; let done = 0, total = 0;
  for (const sl of slots) { const e = S.draft.entries[sl.id]; const sets = e ? e.sets : Array(sl.sets).fill({}); total += sets.length; done += sets.filter(s => s.done).length; }
  return { done, total };
}

/* ================= views ================= */
const QUOTES = ["Small plates add up.", "Show up. Log it. Beat it.", "Strong is built on boring days.", "Future you is watching.", "One more rep than last time.", "Discipline beats motivation."];
function greeting() {
  const h = new Date().getHours(), n = S.settings.name ? ", " + esc(S.settings.name) : "";
  return (h < 12 ? "Morning" : h < 18 ? "Afternoon" : "Evening") + n;
}
function ring(done, target, size = 64) {
  const r = 26, c = 2 * Math.PI * r, p = Math.min(1, done / Math.max(1, target));
  return `<svg class="ring" viewBox="0 0 64 64" width="${size}" height="${size}" role="img" aria-label="${done} of ${target} sessions this week">
    <defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffb21a"/><stop offset="1" stop-color="#ff3d77"/></linearGradient></defs>
    <circle cx="32" cy="32" r="${r}" class="ring-bg"/><circle cx="32" cy="32" r="${r}" class="ring-fg" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - p)}"/>
    <text x="32" y="31" class="ring-n">${done}<tspan class="ring-of">/${target}</tspan></text><text x="32" y="44" class="ring-l">week</text></svg>`;
}

function vToday() {
  ensureDraft();
  const d = S.draft, t = TYPES[d.type], slots = S.plan[d.type] || [], sug = nextType();
  const wk = weekCount(0), streak = weekStreak(), gap = daysSinceLast(), pr = draftProgress();
  const quote = QUOTES[new Date().getDate() % QUOTES.length];
  const nudge = gap != null && gap >= 3 ? `<div class="nudge"><b>${gap} days</b> since your last session. Today's the day.</div>` : "";
  let groupSeen = {};
  const cards = slots.map((sl, i) => {
    let ss = "";
    if (sl.group) { ss = groupSeen[sl.group] ? "second" : "first"; groupSeen[sl.group] = 1; }
    return cardHTML(sl, i + 1, ss);
  }).join("");
  return `<div class="stack">
    ${demoBanner()}
    <header class="hero">
      <div class="hero-txt">
        <span class="eyebrow">${fmtDay(todayISO())}</span>
        <h1>${greeting()}</h1>
        <p class="quote">${quote}</p>
        <div class="chips">
          <span class="chip fire">${streak} week${streak === 1 ? "" : "s"} streak</span>
          ${gap != null ? `<span class="chip">Last: ${gap === 0 ? "today" : gap === 1 ? "yesterday" : gap + "d ago"}</span>` : `<span class="chip">First session ahead</span>`}
        </div>
      </div>
      ${ring(wk, S.settings.weeklyTarget)}
    </header>
    ${nudge}
    ${weightCard()}
    <section class="stack tight">
      <div class="spread"><h2>Session</h2><span class="muted small">Next up: <b style="color:${TYPES[sug].color}">${TYPES[sug].name}</b></span></div>
      <div class="types" role="group" aria-label="Session type">
        ${ORDER.map(k => `<button class="type" data-type="${k}" style="--tc:${TYPES[k].color}" aria-pressed="${d.type === k}">
          <span class="type-n">${TYPES[k].name}</span><span class="type-s">${TYPES[k].sub}</span></button>`).join("")}
      </div>
    </section>
    <div class="session-bar" style="--tc:${t.color}">
      <div><span class="eyebrow" style="color:${t.color}">${t.name}</span><h2>${t.sub}</h2></div>
      <div class="sb-right"><span class="num sb-clock" id="sb-clock">${elapsedTxt()}</span><span class="muted small">·</span><span class="num" id="sb-count">${pr.done}/${pr.total}</span><span class="muted small">sets</span></div>
      <div class="sb-track"><div class="sb-fill" id="sb-fill" style="width:${pr.total ? (100 * pr.done) / pr.total : 0}%"></div></div>
    </div>
    ${cards || `<div class="empty">No exercises in ${t.name}. Add some in Plan.</div>`}
    <div class="field"><label class="eyebrow" for="notes">Session notes</label>
      <textarea id="notes" data-f="notes" placeholder="Energy, sleep, form cues…">${esc(d.notes)}</textarea></div>
    <button class="btn primary big" data-act="finish"><span>Finish session</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg></button>
    <p class="muted small center">Tap ✓ to log a set. Empty boxes use the grey suggestion.</p>
  </div>`;
}

function cardHTML(slot, idx, ss) {
  const e = entryFor(slot), t = TYPES[S.draft.type], h = hintFor(slot, e.ex), last = history(e.ex)[0];
  const best = bestScore(e.ex, slot.kind);
  const wl = slot.kind === "bw" ? "+kg" : "kg", rl = slot.kind === "dist" ? "m" : "reps";
  const lastTxt = last ? `<span class="last-sets">${last.sets.map(s => `<b>${slot.kind === "bw" && !(+s.w > 0) ? "BW" : n2(+s.w)}</b>×${s.r}`).join(" · ")}</span><span class="muted"> · ${ago(last.date)}</span>`
    : `<span class="muted">First time. Set a baseline.</span>`;
  const stage = /pull-up/i.test(e.ex) && slot.kind === "bw" ? `<div class="stage">${pullupStage(e.ex).txt}</div>` : "";
  const rows = e.sets.map((st, i) => {
    const ph = placeholders(slot, e.ex, i);
    const pv = last && last.sets[i], prevTxt = pv ? `${slot.kind === "bw" && !(+pv.w > 0) ? "BW" : n2(+pv.w)}×${pv.r}` : "–";
    const isPR = st.done && best > 0 && score(slot.kind, st.w, st.r) > best + 1e-6;
    return `<div class="set ${st.done ? "done" : ""}" data-i="${i}">
      <span class="sn">${i + 1}</span>
      <span class="prev">${prevTxt}</span>
      <input class="in" data-f="w" inputmode="decimal" enterkeyhint="next" value="${esc(st.w)}" placeholder="${esc(ph.w || "0")}" aria-label="Set ${i + 1} ${wl}">
      <input class="in" data-f="r" inputmode="numeric" enterkeyhint="done" value="${esc(st.r)}" placeholder="${esc(ph.r)}" aria-label="Set ${i + 1} ${rl}">
      <button class="tick" data-act="tick" aria-label="${st.done ? "Undo" : "Log"} set ${i + 1}" aria-pressed="${st.done}"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>
      ${isPR ? `<span class="pr-tag">PR</span>` : ""}
    </div>`;
  }).join("");
  const doneAll = e.sets.length && e.sets.every(s => s.done);
  return `<article class="ex ${doneAll ? "complete" : ""} ${ss ? "ss-" + ss : ""}" data-slot="${esc(slot.id)}" style="--tc:${t.color}">
    <div class="ex-head">
      <span class="ex-idx">${idx}</span>
      <div class="ex-title"><h3>${esc(e.ex)}</h3>
        <p class="target">${slot.sets} × ${slot.lo === slot.hi ? slot.lo : slot.lo + "–" + slot.hi}${slot.kind === "dist" ? " m" : ""} · rest ${restLabel(slot.rest)}${slot.group ? ` · <span class="ss-badge">Superset ${esc(slot.group)}</span>` : ""}</p></div>
      ${doneAll ? `<span class="done-badge">Done</span>` : ""}
    </div>
    ${slot.options.length > 1 ? `<div class="alts" role="group" aria-label="Swap exercise">${slot.options.map(o => `<button class="alt" data-alt="${esc(o)}" aria-pressed="${o === e.ex}">${esc(o)}</button>`).join("")}</div>` : ""}
    <div class="last">Last: ${lastTxt}</div>
    ${stage}
    ${h ? `<div class="hint ${h.up ? "up" : ""}">${esc(h.txt)}</div>` : ""}
    ${slot.note ? `<p class="note-line">${esc(slot.note)}</p>` : ""}
    <div class="sets">
      <div class="set head"><span>Set</span><span>Previous</span><span>${wl}</span><span>${rl}</span><span></span></div>
      ${rows}
    </div>
    <div class="ex-actions"><button class="mini" data-act="addset">+ Add set</button>${e.sets.length > 1 ? `<button class="mini" data-act="rmset">Remove set</button>` : ""}</div>
  </article>`;
}

function weightCard() {
  const today = todayISO(), w = S.weights.find(x => x.date === today), weeks = weeklyWeights(), cur = weeks[0];
  const prev = [...S.weights].reverse().find(x => x.date < today);
  if (w && !S.editWeight) {
    const st = cur ? rateStatus(cur.change) : null;
    return `<div class="wcard logged">
      <div><span class="eyebrow">Weigh-in</span><div class="wbig num">${n2(w.kg)}<small> kg</small></div></div>
      <div class="wside">${cur ? `<span class="muted small">This week avg</span><b class="num">${r1(cur.avg)} kg</b>${cur.change != null ? `<span class="pill ${st.cls}">${cur.change > 0 ? "+" : ""}${r1(cur.change)} · ${st.txt}</span>` : ""}` : ""}
        <button class="link" data-act="editweight">Edit</button></div></div>`;
  }
  return `<form class="wcard" data-form="weight">
    <div><span class="eyebrow">Morning weigh-in</span><p class="muted small">${prev ? `Last: ${n2(prev.kg)} kg · ${ago(prev.date)}` : "Log daily, judge weekly."}</p></div>
    <div class="win"><input class="in big" name="kg" inputmode="decimal" placeholder="${prev ? n2(prev.kg) : "kg"}" value="${w ? n2(w.kg) : ""}" aria-label="Weight in kg"><button class="btn grad">Log</button></div>
  </form>`;
}

/* ---------- Log ---------- */
function vLog() {
  const a = S.month ? parseISO(S.month) : new Date(), first = new Date(a.getFullYear(), a.getMonth(), 1), last = new Date(a.getFullYear(), a.getMonth() + 1, 0);
  const fK = iso(first), lK = iso(last), inM = S.sessions.filter(s => s.date >= fK && s.date <= lK);
  const byDay = {}; for (const s of S.sessions) (byDay[s.date] = byDay[s.date] || []).push(s);
  const lead = (first.getDay() + 6) % 7, tk = todayISO();
  let cells = ["M", "T", "W", "T", "F", "S", "S"].map(d => `<div class="dow">${d}</div>`).join("");
  for (let i = 0; i < lead; i++) cells += `<div class="day out"></div>`;
  for (let i = 1; i <= last.getDate(); i++) {
    const k = iso(new Date(a.getFullYear(), a.getMonth(), i)), ss = byDay[k] || [];
    const col = ss.length ? TYPES[ss[0].type]?.color : "";
    cells += `<div class="day ${ss.length ? "gym" : ""} ${k === tk ? "today" : ""}" ${col ? `style="--tc:${col}"` : ""}><span>${i}</span>${ss.length ? `<i>${ss.map(s => TYPES[s.type]?.short || "").join("+")}</i>` : ""}</div>`;
  }
  const vol = inM.reduce((t, s) => t + sessionVolume(s), 0), prs = inM.reduce((t, s) => t + sessionPRs(s).length, 0);
  const isNow = fK === iso(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  return `<div class="stack">
    ${demoBanner()}
    <div class="spread"><div><span class="eyebrow">Log</span><h1>${first.toLocaleDateString("en-IE", { month: "long", year: "numeric" })}</h1></div>
      <div class="row"><button class="icon" data-act="month" data-d="-1" aria-label="Previous month">‹</button>${isNow ? "" : `<button class="mini" data-act="month" data-d="0">Today</button>`}<button class="icon" data-act="month" data-d="1" aria-label="Next month">›</button></div></div>
    <div class="tiles three">
      <div class="tile"><b class="num">${inM.length}</b><span>Sessions</span></div>
      <div class="tile"><b class="num">${vol >= 1000 ? r1(vol / 1000) + "t" : Math.round(vol)}</b><span>Volume</span></div>
      <div class="tile gold"><b class="num">${prs}</b><span>PRs</span></div>
    </div>
    <div class="card"><div class="cal">${cells}</div>
      <div class="legend">${ORDER.map(k => `<span><i style="background:${TYPES[k].color}"></i>${TYPES[k].name}</span>`).join("")}</div></div>
    ${inM.length ? `<div class="stack tight">${inM.map(sessRow).join("")}</div>` : `<div class="empty">No sessions this month yet.</div>`}
  </div>`;
}
function sessRow(s) {
  const t = TYPES[s.type] || TYPES.ua, open = S.open.has(s.id), prs = sessionPRs(s), sets = s.exercises.reduce((n, e) => n + e.sets.length, 0);
  const head = `<button class="srow" data-open="${esc(s.id)}" aria-expanded="${open}" style="--tc:${t.color}">
    <span class="srow-bar"></span>
    <span class="srow-main"><b>${t.name}</b><span class="muted small">${fmtDay(s.date)}${s.durationMin ? " · " + s.durationMin + " min" : ""} · ${sets} sets</span></span>
    ${prs.length ? `<span class="pill gold">${prs.length} PR</span>` : ""}<span class="chev">›</span></button>`;
  if (!open) return `<div>${head}</div>`;
  const body = s.exercises.map(e => `<li><span>${esc(e.ex)}${prs.includes(e.ex) ? ' <span class="pill gold sm">PR</span>' : ""}</span><span class="num muted">${e.sets.map(st => (e.kind === "bw" && !(+st.w > 0) ? "BW" : n2(+st.w)) + "×" + st.r).join(" · ")}</span></li>`).join("");
  return `<div>${head}<div class="sdetail" style="--tc:${t.color}"><ul class="slist">${body}</ul>${s.notes ? `<p class="note-line">${esc(s.notes)}</p>` : ""}
    <button class="mini danger" data-act="delsession" data-id="${esc(s.id)}">${S.arm === s.id ? "Tap again to delete" : "Delete session"}</button></div></div>`;
}

/* ---------- Progress ---------- */
function vProgress() {
  const weeks = weeklyWeights(), cur = weeks[0], first = weeks[weeks.length - 1], goal = +S.settings.goalKg;
  let hero = `<div class="card hero-w"><span class="eyebrow">Body weight</span><p class="muted">Log your weight each morning to see weekly averages here.</p><button class="btn grad" data-act="addweight">Log a weigh-in</button></div>`;
  if (cur) {
    const lost = first && first !== cur ? cur.avg - first.avg : 0, toGo = cur.avg - goal;
    const recent = weeks.slice(0, 4).filter(w => w.change != null).map(w => w.change);
    const rate = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
    const eta = rate < -0.05 && toGo > 0 ? addDays(new Date(), Math.round((toGo / -rate) * 7)) : null;
    const st = rateStatus(cur.change);
    const stalled = weeks.length >= 3 && weeks[0].change != null && weeks[1].change != null && weeks[0].change > -0.2 && weeks[1].change > -0.2;
    hero = `<div class="card hero-w">
      <div class="spread"><span class="eyebrow">This week's average</span><button class="mini" data-act="addweight">+ Weigh-in</button></div>
      <div class="hw-row"><div class="wbig num">${r1(cur.avg)}<small> kg</small></div>
        ${cur.change != null ? `<span class="pill ${st.cls} lg">${cur.change > 0 ? "+" : ""}${r1(cur.change)} kg · ${st.txt}</span>` : ""}</div>
      <div class="hw-stats">
        <div><b class="num ${lost < 0 ? "good-t" : ""}">${lost > 0 ? "+" : ""}${r1(lost)}</b><span>kg since start</span></div>
        <div><b class="num">${toGo > 0 ? r1(toGo) : "0"}</b><span>${toGo > 0 ? "kg to " + n2(goal) : "Goal reached"}</span></div>
        <div><b class="num">${eta ? fmtShort(eta) : "—"}</b><span>Goal ETA</span></div>
      </div>
      <div class="goalbar"><div style="width:${Math.max(4, Math.min(100, first && first.avg > goal ? (100 * (first.avg - cur.avg)) / (first.avg - goal) : 0))}%"></div></div>
      ${stalled ? `<div class="nudge small">Two slow weeks in a row. Trim ~150 kcal a day or add 2k steps.</div>` : ""}
    </div>`;
  }
  const weekRows = weeks.slice(0, 10).map(w => { const st = rateStatus(w.change); return `<tr><td>${fmtShort(parseISO(w.week))}</td><td class="num"><b>${r1(w.avg)}</b> <span class="muted small">(${w.n}d)</span></td><td class="num ${w.change != null && w.change < 0 ? "good-t" : w.change > 0 ? "bad-t" : ""}">${w.change == null ? "—" : (w.change > 0 ? "+" : "") + r1(w.change)}</td><td><span class="pill ${st.cls} sm">${st.txt}</span></td></tr>`; }).join("");
  // training
  const total = S.sessions.length, cut = Date.now() - 30 * 864e5;
  const prs30 = S.sessions.filter(s => s.ts >= cut).reduce((t, s) => t + sessionPRs(s).length, 0);
  const logged = [...new Set(S.sessions.flatMap(s => s.exercises.map(e => e.ex)))];
  const order = [...new Set([...allSlots().flatMap(s => s.options), ...logged])].filter(x => logged.includes(x));
  if (!S.liftEx || !order.includes(S.liftEx)) S.liftEx = order[0];
  const lift = S.liftEx ? liftSeries(S.liftEx) : null;
  const board = order.map(ex => { const sl = slotByEx(ex), kind = sl ? sl.kind : "w"; let b = null, bs = 0; for (const h of history(ex)) for (const st of h.sets) { const sc = score(kind, st.w, st.r); if (sc > bs) { bs = sc; b = { ...st, date: h.date }; } } return { ex, b, kind }; }).filter(x => x.b);
  return `<div class="stack">
    ${demoBanner()}
    <div><span class="eyebrow">Progress</span><h1>Your numbers</h1></div>
    ${hero}
    ${aiProgressCard()}
    ${S.weights.length >= 2 ? `<div class="card"><div class="spread"><span class="eyebrow">Weight · last 12 weeks</span><span class="legend inline"><span><i class="dot"></i>Daily</span><span><i class="lineK"></i>Weekly avg</span></span></div>${weightChart()}</div>` : ""}
    ${weeks.length ? `<div class="card"><span class="eyebrow">Weekly averages · Mon–Sun</span><table class="wt"><thead><tr><th>Week</th><th>Avg kg</th><th>Change</th><th></th></tr></thead><tbody>${weekRows}</tbody></table></div>` : ""}
    <div class="tiles">
      <div class="tile"><b class="num">${total}</b><span>Sessions</span></div>
      <div class="tile"><b class="num">${weekCount(0)}<small>/${S.settings.weeklyTarget}</small></b><span>This week</span></div>
      <div class="tile fire"><b class="num">${weekStreak()}</b><span>Week streak</span></div>
      <div class="tile gold"><b class="num">${prs30}</b><span>PRs · 30 days</span></div>
    </div>
    ${lift ? `<div class="card"><label class="eyebrow" for="liftsel">Lift progress</label>
      <select id="liftsel" class="in sel" data-f="lift">${order.map(ex => `<option ${ex === S.liftEx ? "selected" : ""}>${esc(ex)}</option>`).join("")}</select>
      <div class="lift-stats"><div><span class="muted small">Best</span><b class="num">${lift.bestTxt}</b></div><div><span class="muted small">Since first</span><b class="num ${lift.change > 0 ? "good-t" : lift.change < 0 ? "bad-t" : ""}">${lift.change > 0 ? "+" : ""}${r1(lift.change)} ${lift.unit}</b></div></div>
      ${lift.pts.length > 1 ? lineChart(lift.pts, lift.unit) : `<p class="muted small">Log this lift again to see a trend.</p>`}
      <p class="muted small">${lift.unit === "kg e1RM" ? "Estimated 1-rep max per session: weight × (1 + reps ÷ 30). Bodyweight moves include your bodyweight." : ""}</p></div>` : `<div class="empty">Finish your first session to see lift charts and PRs.</div>`}
    ${board.length ? `<div class="card"><span class="eyebrow">Personal bests</span><ul class="slist">${board.map(x => `<li><span>${esc(x.ex)}<br><span class="muted small">${fmtDay(x.b.date)}</span></span><b class="num">${x.kind === "bw" && !(+x.b.w > 0) ? "BW" : n2(+x.b.w) + " kg"} × ${x.b.r}${x.kind === "dist" ? " m" : ""}</b></li>`).join("")}</ul></div>` : ""}
  </div>`;
}
function liftSeries(ex) {
  const sl = slotByEx(ex), kind = sl ? sl.kind : "w";
  const hist = history(ex).reverse();
  const unit = kind === "dist" ? "kg" : kind === "bw" ? "kg e1RM" : "kg e1RM";
  const pts = hist.map(h => ({ t: parseISO(h.date).getTime(), y: kind === "dist" ? Math.max(...h.sets.map(s => +s.w || 0)) : Math.max(...h.sets.map(s => score(kind, s.w, s.r))) }));
  let best = null, bs = 0; for (const h of hist) for (const st of h.sets) { const sc = score(kind, st.w, st.r); if (sc > bs) { bs = sc; best = st; } }
  return { pts, unit, change: pts.length > 1 ? pts[pts.length - 1].y - pts[0].y : 0, bestTxt: best ? (kind === "bw" && !(+best.w > 0) ? "BW" : n2(+best.w) + " kg") + " × " + best.r : "—" };
}

/* ---------- charts (hand-drawn SVG) ---------- */
function niceStep(range, n = 4) { const raw = range / n, mag = Math.pow(10, Math.floor(Math.log10(raw || 1))), k = raw / mag; return (k <= 1 ? 1 : k <= 2 ? 2 : k <= 2.5 ? 2.5 : k <= 5 ? 5 : 10) * mag; }
function weightChart() {
  const W = 360, H = 200, L = 34, R = 8, T = 12, B = 24, end = parseISO(todayISO()), start = addDays(end, -83);
  const sK = iso(start), pts = S.weights.filter(w => w.date >= sK);
  if (pts.length < 2) return `<p class="muted small">Keep logging for a chart.</p>`;
  const weeks = weeklyWeights().filter(w => w.week >= iso(monday(start))).reverse();
  const goal = +S.settings.goalKg;
  let lo = Math.min(...pts.map(p => p.kg)), hi = Math.max(...pts.map(p => p.kg));
  const showGoal = goal && goal >= lo - 3; if (showGoal) lo = Math.min(lo, goal);
  if (hi - lo < 2) { lo -= 1; hi += 1; }
  const st = niceStep(hi - lo); lo = Math.floor(lo / st) * st; hi = Math.ceil(hi / st) * st;
  const x = t => L + ((t - start) / (end - start)) * (W - L - R), y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  let g = ""; for (let v = lo; v <= hi + 1e-9; v += st) g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 6}" y="${y(v) + 3.5}" class="axis" text-anchor="end">${n2(v)}</text>`;
  const dots = pts.map(p => `<circle cx="${x(parseISO(p.date)).toFixed(1)}" cy="${y(p.kg).toFixed(1)}" r="2.4" class="wdot"/>`).join("");
  const wp = weeks.map(w => ({ x: x(addDays(parseISO(w.week), 3)), y: y(w.avg) })).filter(p => p.x >= L - 1);
  const path = wp.map((p, i) => (i ? "L" : "M") + p.x.toFixed(1) + " " + p.y.toFixed(1)).join(" ");
  const area = wp.length > 1 ? `<path d="${path} L${wp[wp.length - 1].x.toFixed(1)} ${H - B} L${wp[0].x.toFixed(1)} ${H - B} Z" fill="url(#wa)"/>` : "";
  return `<div class="chartbox"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Body weight over the last 12 weeks">
    <defs><linearGradient id="wl" x1="0" x2="1"><stop offset="0" stop-color="#ffb21a"/><stop offset="1" stop-color="#ff3d77"/></linearGradient>
    <linearGradient id="wa" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3d7ff0" stop-opacity=".25"/><stop offset="1" stop-color="#3d7ff0" stop-opacity="0"/></linearGradient></defs>
    ${g}${showGoal ? `<line x1="${L}" x2="${W - R}" y1="${y(goal)}" y2="${y(goal)}" class="goal"/><text x="${W - R}" y="${y(goal) - 5}" class="axis goal-t" text-anchor="end">Goal ${n2(goal)}</text>` : ""}
    ${area}${dots}${wp.length > 1 ? `<path d="${path}" class="wline"/>` : ""}${wp.map(p => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.6" class="wpt"/>`).join("")}
    <text x="${L}" y="${H - 6}" class="axis">${fmtShort(start)}</text><text x="${W - R}" y="${H - 6}" class="axis" text-anchor="end">Today</text></svg></div>`;
}
function lineChart(pts, unit) {
  const W = 360, H = 190, L = 38, R = 10, T = 14, B = 24;
  const ys = pts.map(p => p.y); let lo = Math.min(...ys), hi = Math.max(...ys); if (hi - lo < 2) { lo -= 1; hi += 1; }
  const st = niceStep(hi - lo); lo = Math.floor(lo / st) * st; hi = Math.ceil(hi / st) * st;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t, x = t => L + (t1 === t0 ? 0 : (t - t0) / (t1 - t0)) * (W - L - R), y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  let g = ""; for (let v = lo; v <= hi + 1e-9; v += st) g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 6}" y="${y(v) + 3.5}" class="axis" text-anchor="end">${n2(r1(v))}</text>`;
  const d = pts.map((p, i) => (i ? "L" : "M") + x(p.t).toFixed(1) + " " + y(p.y).toFixed(1)).join(" "), lp = pts[pts.length - 1];
  return `<div class="chartbox"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Lift progress in ${unit}">
    <defs><linearGradient id="la" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6aa8ff" stop-opacity=".25"/><stop offset="1" stop-color="#6aa8ff" stop-opacity="0"/></linearGradient>
    <linearGradient id="ll" x1="0" x2="1"><stop offset="0" stop-color="#33c3ff"/><stop offset="1" stop-color="#9d7bff"/></linearGradient></defs>
    ${g}<path d="${d} L${x(t1).toFixed(1)} ${H - B} L${x(t0).toFixed(1)} ${H - B} Z" fill="url(#la)"/>
    <path d="${d}" class="lline"/>${pts.length <= 40 ? pts.map(p => `<circle cx="${x(p.t).toFixed(1)}" cy="${y(p.y).toFixed(1)}" r="2.6" class="lpt"/>`).join("") : ""}
    <circle cx="${x(lp.t).toFixed(1)}" cy="${y(lp.y).toFixed(1)}" r="5.5" class="lend"/>
    <text x="${L}" y="${H - 6}" class="axis">${fmtShort(new Date(t0))}</text><text x="${W - R}" y="${H - 6}" class="axis" text-anchor="end">${fmtShort(new Date(t1))}</text>
    <text x="${L}" y="9" class="axis">${unit}</text></svg></div>`;
}

/* ---------- Plan ---------- */
function vPlan() {
  const st = S.settings;
  const block = t => `<section class="card plan" style="--tc:${TYPES[t].color}">
    <div class="plan-head"><span class="dotc"></span><div><h2>${TYPES[t].name}</h2><span class="muted small">${TYPES[t].sub} · ${S.plan[t].length} exercises</span></div></div>
    <ul class="plist">${S.plan[t].map((sl, i) => planRow(t, sl, i)).join("")}</ul>
    <form class="add" data-form="addslot" data-type="${t}"><input class="in" name="name" placeholder="Add exercise, e.g. Dips" aria-label="New exercise for ${TYPES[t].name}"><button class="btn">Add</button></form>
  </section>`;
  return `<div class="stack">
    ${demoBanner()}
    <div><span class="eyebrow">Plan</span><h1>Upper / Lower × 2</h1>
      <p class="muted">Mon Upper A · Tue Lower A · Thu Upper B · Sat Lower B. Busy week? Do Upper A + Lower B.</p></div>
    ${ORDER.map(block).join("")}
    <section class="card"><h2>Rules</h2><ul class="rules">
      <li><b>Add weight</b> when every set hits the top of the rep range: +2.5 kg upper, +5 kg lower. The app tells you.</li>
      <li><b>Effort:</b> stop 1–2 reps short on big lifts; go close to failure on the last set of small ones.</li>
      <li><b>Deload</b> every 6–8 weeks, or after 2 stalled weeks: half the sets for a week.</li>
      <li><b>Pull-ups:</b> stage 1 negatives → 2: 1–4 reps → 3: 5–7 reps → 4: weighted once you hit 3 × 8.</li></ul></section>
    <section class="card"><h2>Settings</h2>
      <form class="settings" data-form="settings">
        <label>Your name<input class="in" name="name" value="${esc(st.name)}" placeholder="For the greeting"></label>
        <label>Goal weight (kg)<input class="in" name="goalKg" inputmode="decimal" value="${esc(st.goalKg)}"></label>
        <label>Target loss per week (kg)<input class="in" name="rate" inputmode="decimal" value="${esc(st.rate)}"></label>
        <label>Sessions per week<input class="in" name="weeklyTarget" inputmode="numeric" value="${esc(st.weeklyTarget)}"></label>
        <label class="check"><input type="checkbox" name="sound" ${st.sound !== false ? "checked" : ""}>Rest-over beep</label>
        <label class="check"><input type="checkbox" name="vibrate" ${st.vibrate !== false ? "checked" : ""}>Vibrate when rest ends</label>
        <button type="button" class="btn" data-act="testsound">Test sound</button>
        <button class="btn grad">Save settings</button>
      </form></section>
    ${aiSettingsCard()}
    ${driveCard()}
    <section class="card"><h2>Your data</h2>
      <p class="muted small">Everything is stored on this device${DB.kind === "idb" ? "" : " (" + DB.kind + " storage)"}. Export a backup now and then.</p>
      <div class="row wrap">
        <button class="btn" data-act="export">Export backup (.json)</button>
        <button class="btn" data-act="csv">Export CSV</button>
        <label class="btn file">Import backup<input type="file" accept="application/json,.json" data-f="import" hidden></label>
      </div>
      <div class="row wrap" style="margin-top:10px">
        <button class="mini" data-act="resetplan">${S.arm === "resetplan" ? "Tap again to reset plan" : "Reset plan to default"}</button>
        <button class="mini danger" data-act="wipe">${S.arm === "wipe" ? "Tap again: delete ALL data" : "Delete all data"}</button>
      </div></section>
    <p class="muted small center">Gym Log · local-first · v2.1</p>
  </div>`;
}
function planRow(t, sl, i) {
  const key = t + ":" + sl.id, open = S.planOpen === key, list = S.plan[t];
  const head = `<button class="prow" data-popen="${esc(key)}" aria-expanded="${open}">
    <span class="pn">${i + 1}</span><span class="pmain"><b>${esc(sl.options[0])}</b><span class="muted small">${sl.sets} × ${sl.lo === sl.hi ? sl.lo : sl.lo + "–" + sl.hi}${sl.kind === "dist" ? " m" : ""} · ${restLabel(sl.rest)}${sl.options.length > 1 ? " · " + (sl.options.length - 1) + " alt" : ""}${sl.group ? " · SS " + esc(sl.group) : ""}</span></span><span class="chev">›</span></button>`;
  if (!open) return `<li>${head}</li>`;
  return `<li>${head}<form class="pedit" data-form="slot" data-type="${t}" data-id="${esc(sl.id)}">
    <div class="pgrid">
      <label>Sets<input class="in" name="sets" inputmode="numeric" value="${sl.sets}"></label>
      <label>Reps min<input class="in" name="lo" inputmode="numeric" value="${sl.lo}"></label>
      <label>Reps max<input class="in" name="hi" inputmode="numeric" value="${sl.hi}"></label>
      <label>Rest (s)<input class="in" name="rest" inputmode="numeric" value="${sl.rest}"></label>
      <label>Increment (kg)<input class="in" name="inc" inputmode="decimal" value="${sl.inc}"></label>
      <label>Type<select class="in sel" name="kind">${[["w", "Weight"], ["bw", "Bodyweight"], ["dist", "Distance"]].map(([v, l]) => `<option value="${v}" ${sl.kind === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    </div>
    <label>Note<input class="in" name="note" value="${esc(sl.note || "")}" placeholder="Form cue"></label>
    <span class="eyebrow">Exercise + alternatives</span>
    <div class="opts">${sl.options.map((o, j) => `<span class="opt">${esc(o)}${sl.options.length > 1 ? `<button type="button" data-act="rmopt" data-type="${t}" data-id="${esc(sl.id)}" data-j="${j}" aria-label="Remove ${esc(o)}">✕</button>` : ""}</span>`).join("")}</div>
    <div class="add"><input class="in" name="newopt" placeholder="Add alternative"><button type="button" class="btn" data-act="addopt" data-type="${t}" data-id="${esc(sl.id)}">Add</button></div>
    <div class="row wrap">
      <button class="btn grad">Save</button>
      <button type="button" class="icon" data-act="mv" data-type="${t}" data-i="${i}" data-d="-1" ${i === 0 ? "disabled" : ""} aria-label="Move up">↑</button>
      <button type="button" class="icon" data-act="mv" data-type="${t}" data-i="${i}" data-d="1" ${i === list.length - 1 ? "disabled" : ""} aria-label="Move down">↓</button>
      <button type="button" class="mini danger" data-act="rmslot" data-type="${t}" data-id="${esc(sl.id)}">${S.arm === "rm" + sl.id ? "Tap again to remove" : "Remove"}</button>
    </div></form></li>`;
}
const demoBanner = () => DEMO ? `<p class="demo">Demo mode: sample data, nothing is saved. Open the address without <b>?demo</b> / <b>#demo</b> to use the real app.</p>` : "";

/* ================= render + navigation ================= */
const TABS = ["today", "log", "progress", "plan"];
function render() {
  document.querySelectorAll("nav.tabs button").forEach(b => b.setAttribute("aria-current", b.dataset.tab === S.tab ? "page" : "false"));
  if (!S.loaded) return;
  $("#app").innerHTML = { today: vToday, log: vLog, progress: vProgress, plan: vPlan }[S.tab]();
}
/* Tab lives in memory only. Writing it to the URL made home-screen web apps reopen on the last tab. */
function go(tab) { S.tab = tab; S.arm = null; render(); window.scrollTo(0, 0); }
let toastT;
function toast(m) { const t = $("#toast"); t.textContent = m; t.hidden = false; t.classList.remove("in"); void t.offsetWidth; t.classList.add("in"); clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2600); }
function haptic(ms = 12) { try { navigator.vibrate?.(ms); } catch (e) {} }

/* ---------- today: card-level updates without a full re-render ---------- */
function slotById(id) { return (S.plan[S.draft.type] || []).find(s => s.id === id); }
function refreshCard(card) {
  const slot = slotById(card.dataset.slot); if (!slot) return;
  const idx = [...document.querySelectorAll(".ex")].indexOf(card) + 1, ss = card.classList.contains("ss-first") ? "first" : card.classList.contains("ss-second") ? "second" : "";
  const tmp = document.createElement("div"); tmp.innerHTML = cardHTML(slot, idx, ss); card.replaceWith(tmp.firstElementChild);
  const p = draftProgress(); const c = $("#sb-count"), f = $("#sb-fill"); if (c) c.textContent = p.done + "/" + p.total; if (f) f.style.width = (p.total ? (100 * p.done) / p.total : 0) + "%";
}
function tickSet(card, row) {
  const slot = slotById(card.dataset.slot), e = entryFor(slot), i = +row.dataset.i, st = e.sets[i];
  if (st.done) { st.done = false; saveDraft(); refreshCard(card); return; }
  const ph = placeholders(slot, e.ex, i);
  const w = st.w === "" ? ph.w || "0" : st.w, r = st.r === "" ? ph.r : st.r;
  if (!(num(r) > 0)) { toast("Enter reps first"); row.querySelector('[data-f="r"]').focus(); return; }
  st.w = String(isNaN(num(w)) ? 0 : num(w)); st.r = String(Math.round(num(r))); st.done = true;
  if (!S.draft.startedAt) S.draft.startedAt = Date.now();
  const best = bestScore(e.ex, slot.kind), isPR = best > 0 && score(slot.kind, st.w, st.r) > best + 1e-6;
  const rect = row.getBoundingClientRect();
  saveDraft(); refreshCard(card); haptic(isPR ? [20, 40, 20] : 15);
  const allDone = e.sets.every(s => s.done);
  startRest(slot.rest, allDone ? "Next exercise" : "Rest");
  if (isPR) { confetti(40, rect.right - 30, rect.top + rect.height / 2); toast("New PR on " + e.ex); }
}

/* ---------- finishing ---------- */
async function finish() {
  const d = S.draft, slots = S.plan[d.type] || [], exercises = [];
  for (const sl of slots) {
    const e = d.entries[sl.id]; if (!e) continue;
    const sets = e.sets.filter(s => s.done || num(s.r) > 0).map(s => ({ w: isNaN(num(s.w)) ? 0 : num(s.w), r: Math.round(num(s.r)) })).filter(s => s.r > 0);
    if (sets.length) exercises.push({ slot: sl.id, ex: e.ex, kind: sl.kind, sets });
  }
  if (!exercises.length) { toast("Log at least one set first"); return; }
  const ts = Date.now(), s = { id: uid("s"), type: d.type, date: todayISO(), ts, exercises, notes: (d.notes || "").trim(), durationMin: d.startedAt ? Math.max(1, Math.round((ts - d.startedAt) / 60000)) : null };
  const prs = sessionPRs(s);
  try { await DB.put("sessions", s); } catch (e) { toast("Couldn't save. Is storage full?"); return; }
  S.sessions.unshift(s); S.draft = newDraft(nextType()); await DB.put("meta", S.draft, "draft").catch(() => {}); markDirty();
  stopRest(); render(); window.scrollTo(0, 0);
  const sets = exercises.reduce((n, e) => n + e.sets.length, 0), vol = sessionVolume(s);
  openSheet(`<div class="done-sheet" style="--tc:${TYPES[s.type].color}">
    <div class="trophy"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${prs.length ? "M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3" : "M5 12.5l4.5 4.5L19 7.5"}"/></svg></div>
    <h2>${prs.length ? prs.length + " new PR" + (prs.length > 1 ? "s" : "") + "!" : "Session done!"}</h2>
    <p class="muted">${TYPES[s.type].name} · ${fmtDay(s.date)}</p>
    <div class="tiles three">
      <div class="tile"><b class="num">${s.durationMin || "—"}</b><span>Minutes</span></div>
      <div class="tile"><b class="num">${sets}</b><span>Sets</span></div>
      <div class="tile"><b class="num">${vol >= 1000 ? r1(vol / 1000) + "t" : Math.round(vol)}</b><span>Volume kg</span></div>
    </div>
    ${prs.length ? `<ul class="slist">${prs.map(p => `<li><span>${esc(p)}</span><span class="pill gold sm">PR</span></li>`).join("")}</ul>` : `<p class="muted small">No PRs today. Consistency is the PR.</p>`}
    <p class="muted small">Week: ${weekCount(0)}/${S.settings.weeklyTarget} sessions. Next up: <b>${TYPES[S.draft.type].name}</b>.</p>
    ${driveLine()}
    <button class="btn primary big" data-act="closesheet">Nice</button></div>`);
  confetti(prs.length ? 160 : 90);
}

/* ---------- AI coach: bring-your-own key, calls the Claude API directly from this device ---------- */
const AI_MODEL = "gemini-3.8-flash", AI_URL = m => "https://generativelanguage.googleapis.com/v1beta/models/" + m + ":generateContent";
const AI_SYSTEM = "You are a practical strength and body-composition coach reviewing one person's gym log. The data is JSON: weigh-ins (kg by date), training sessions (type, duration, notes, exercises with kg x reps per set), goal weight, target loss per week and target sessions per week. Write a concise weekly review in plain text (no markdown tables, under 250 words) with these parts: 1) Bodyweight: the trend over the last 4 weeks against the target rate, and whether you are on track for the goal. 2) Training: consistency against the target, which lifts are progressing or stalling (compare recent sessions with earlier ones), and any new PRs. 3) Notes: anything in the session notes worth acting on. 4) Three specific changes for next week. Use only the data given, and say so if the data is too thin to judge. You are not a doctor: if notes suggest pain, injury, or disordered eating, say so and recommend a professional.";
async function saveAiKey(v) { S.aiKey = v || null; try { await DB.put("meta", v || "", "aiKey"); } catch (e) {} }
function aiPayload() {
  return {
    today: todayISO(), goalKg: +S.settings.goalKg, targetLossPerWeekKg: +S.settings.rate, targetSessionsPerWeek: +S.settings.weeklyTarget,
    weighIns: S.weights.map(w => ({ date: w.date, kg: w.kg })),
    sessions: S.sessions.map(s => ({ date: s.date, type: TYPES[s.type]?.name || s.type, durationMin: s.durationMin, notes: s.notes || "", exercises: s.exercises.map(e => ({ exercise: e.ex, sets: e.sets.map(st => ({ kg: +st.w || 0, reps: +st.r || 0 })) })) }))
  };
}
function aiProgressCard() {
  return `<section class="card"><span class="eyebrow">AI coach</span>
    <p class="muted small">${S.aiKey ? "A plain-English review of your weight, training and notes from the last few weeks." : "Add your free Gemini API key in Plan → AI coach to get a weekly review."}</p>
    <button class="btn grad" data-act="aireview">Generate weekly review</button></section>`;
}
function aiSettingsCard() {
  return `<section class="card"><h2>AI coach</h2>
    <p class="muted small">Uses your own free Gemini API key from Google AI Studio. The key is stored only on this device and is not included in backups. A review sends your full history (weigh-ins, sessions and notes) to Google. On the free tier, Google may use that data to improve its products and human reviewers may read it.</p>
    <form class="add" data-form="aikey"><input class="in" name="key" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${S.aiKey ? "Key saved. Paste a new one to replace" : "AIza…"}" aria-label="Gemini API key"><button class="btn grad">Save</button></form>
    <div class="row wrap">${S.aiKey ? `<span class="pill good sm">Key saved</span><button class="mini danger" data-act="aiclear">Remove key</button>` : `<span class="pill slow sm">No key</span>`}</div></section>`;
}
async function aiReview() {
  if (!S.aiKey) return toast("Add your API key in Plan → AI coach");
  openSheet(`<div class="done-sheet"><h2>Weekly review</h2><p class="muted">Reading your log…</p></div>`);
  try {
    const res = await fetch(AI_URL(AI_MODEL), { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": S.aiKey }, body: JSON.stringify({ systemInstruction: { parts: [{ text: AI_SYSTEM }] }, contents: [{ role: "user", parts: [{ text: "Here is my data as JSON. Write this week's review.\n\n" + JSON.stringify(aiPayload()) }] }], generationConfig: { maxOutputTokens: 4000 } }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const err = new Error((data.error && data.error.message) || "HTTP " + res.status); err.status = res.status; throw err; }
    const cand = (data.candidates || [])[0];
    if (!cand || !cand.content) throw new Error(data.promptFeedback && data.promptFeedback.blockReason ? "the request was blocked (" + data.promptFeedback.blockReason + ")" : "no answer came back");
    const text = cand.content.parts.map(p => p.text || "").join("").trim() || "No review text came back.";
    openSheet(`<div class="done-sheet"><h2>Weekly review</h2><div class="ai-text">${esc(text)}</div><p class="muted small">Generated by ${AI_MODEL} from your log. Not medical advice.</p><button class="btn primary big" data-act="closesheet">Done</button></div>`);
  } catch (e) {
    const m = e && (e.status === 400 || e.status === 403) ? "Key rejected or no access. Check it in Plan → AI coach. (" + e.message + ")" : "Review failed: " + (e && e.message ? e.message : "network error");
    openSheet(`<div class="done-sheet"><h2>Weekly review</h2><p class="muted">${esc(m)}</p><button class="btn big" data-act="closesheet">Close</button></div>`);
  }
}

/* ---------- sheet (bottom modal) ---------- */
function openSheet(html) { $("#sheet").innerHTML = html; $("#sheet").hidden = false; $("#sheet-bg").hidden = false; requestAnimationFrame(() => { $("#sheet").classList.add("in"); $("#sheet-bg").classList.add("in"); }); }
function closeSheet() { $("#sheet").classList.remove("in"); $("#sheet-bg").classList.remove("in"); setTimeout(() => { $("#sheet").hidden = true; $("#sheet-bg").hidden = true; }, 220); }
function weightSheet() {
  openSheet(`<form class="stack" data-form="weightpast"><h2>Log a weigh-in</h2>
    <label class="eyebrow">Date<input class="in" type="date" name="date" value="${todayISO()}" max="${todayISO()}"></label>
    <label class="eyebrow">Weight (kg)<input class="in big" name="kg" inputmode="decimal" placeholder="${S.weights.length ? n2(latestKg()) : "kg"}"></label>
    <button class="btn primary big">Save</button>
    ${S.weights.length ? `<span class="eyebrow">Recent</span><ul class="slist">${[...S.weights].reverse().slice(0, 7).map(w => `<li><span>${fmtDay(w.date)}</span><span><b class="num">${n2(w.kg)} kg</b> <button type="button" class="mini danger" data-act="delweight" data-date="${w.date}">✕</button></span></li>`).join("")}</ul>` : ""}
  </form>`);
}
async function saveWeight(date, kg) {
  if (!(kg > 25 && kg < 400)) { toast("Enter a weight in kg"); return false; }
  const rec = { date, kg: Math.round(kg * 100) / 100 };
  await DB.put("weights", rec);
  S.weights = S.weights.filter(w => w.date !== date).concat(rec).sort((a, b) => (a.date < b.date ? -1 : 1));
  markDirty(); return true;
}

/* ================= rest timer ================= */
const T = { end: 0, total: 0, iv: null, label: "Rest", ac: null, lock: null };
function audio() {
  try {
    if (T.ac && T.ac.state === "closed") T.ac = null;
    if (!T.ac) T.ac = new (window.AudioContext || window.webkitAudioContext)();
    if (navigator.audioSession) navigator.audioSession.type = "playback"; // iOS: play even with the silent switch on
    if (T.ac.state === "suspended") T.ac.resume();
  } catch (e) {}
}
function beep(force) {
  if (!force && S.settings.sound === false) return;
  audio(); const ac = T.ac; if (!ac) return;
  const play = () => { const t0 = ac.currentTime + 0.05; [0, 0.3, 0.6].forEach((d, i) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = "sine"; o.frequency.value = i === 2 ? 1320 : 990; g.gain.setValueAtTime(0.0001, t0 + d); g.gain.exponentialRampToValueAtTime(0.6, t0 + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.24); o.connect(g).connect(ac.destination); o.start(t0 + d); o.stop(t0 + d + 0.26); }); };
  if (ac.state === "running") play(); else ac.resume().then(play, () => {});
}
function startRest(sec, label) {
  audio(); T.total = sec; T.end = Date.now() + sec * 1000; T.label = label || "Rest";
  $("#timer").hidden = false; $("#timer").classList.remove("over"); clearInterval(T.iv); T.iv = setInterval(tickTimer, 250); tickTimer();
  try { if ("wakeLock" in navigator && !T.lock) navigator.wakeLock.request("screen").then(l => { T.lock = l; l.addEventListener?.("release", () => (T.lock = null)); }).catch(() => {}); } catch (e) {}
}
function stopRest() { clearInterval(T.iv); $("#timer").hidden = true; try { T.lock?.release(); } catch (e) {} T.lock = null; }
function tickTimer() {
  const left = (T.end - Date.now()) / 1000, c = 2 * Math.PI * 19, fg = $("#timer-fg");
  $("#timer-label").textContent = left > 0 ? T.label : "Go!";
  $("#timer-time").textContent = left > 0 ? mmss(left) : "+" + mmss(-left);
  fg.style.strokeDasharray = c; fg.style.strokeDashoffset = left > 0 ? c * (1 - left / T.total) : 0;
  if (left <= 0 && !$("#timer").classList.contains("over")) { $("#timer").classList.add("over"); beep(); if (S.settings.vibrate !== false) haptic([200, 100, 200]); }
  if (left < -90) stopRest();
}

/* ================= confetti ================= */
function confetti(n = 120, ox, oy) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const cv = $("#confetti"), ctx = cv.getContext("2d"), dpr = window.devicePixelRatio || 1;
  cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; ctx.scale(dpr, dpr);
  const cols = ["#ffb21a", "#ff3d77", "#2ee6a6", "#33c3ff", "#9d7bff", "#ffe066"];
  const P = Array.from({ length: n }, () => ({ x: ox ?? innerWidth / 2, y: oy ?? innerHeight * 0.35, vx: (Math.random() - 0.5) * 12, vy: -Math.random() * 13 - 4, r: Math.random() * 6 + 4, c: cols[(Math.random() * cols.length) | 0], a: Math.random() * 6, va: (Math.random() - 0.5) * 0.4 }));
  let f = 0; cv.style.display = "block";
  (function frame() {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of P) { p.vy += 0.32; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.a += p.va; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a); ctx.fillStyle = p.c; ctx.fillRect(-p.r / 2, -p.r / 4, p.r, p.r / 2); ctx.restore(); }
    if (++f < 150) requestAnimationFrame(frame); else { ctx.clearRect(0, 0, innerWidth, innerHeight); cv.style.display = "none"; }
  })();
}

/* ================= export / import ================= */
function download(name, text, type) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
const backupData = () => ({ app: "gymlog", version: 2, exportedAt: new Date().toISOString(), plan: S.plan, settings: S.settings, sessions: S.sessions, weights: S.weights });
function exportJSON() { download(`gymlog-backup-${todayISO()}.json`, JSON.stringify(backupData(), null, 1), "application/json"); }
function exportCSV() {
  const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`, rows = [["date", "session", "exercise", "set", "weight_kg", "reps"].join(",")];
  for (const s of [...S.sessions].reverse()) for (const e of s.exercises) e.sets.forEach((st, i) => rows.push([s.date, TYPES[s.type]?.name, q(e.ex), i + 1, st.w, st.r].join(",")));
  rows.push("", "date,bodyweight_kg"); for (const w of S.weights) rows.push(w.date + "," + w.kg);
  download(`gymlog-${todayISO()}.csv`, rows.join("\n"), "text/csv");
}
/* Accepts this app's backup, or the original Gym Log server's db.json. */
function convertImport(o) {
  if (o && o.app === "gymlog" && Array.isArray(o.sessions)) return { plan: normPlan(o.plan) || clone(DEFAULT_PLAN), settings: { ...DEFAULT_SETTINGS, ...(o.settings || {}) }, sessions: o.sessions, weights: Array.isArray(o.weights) ? o.weights : [] };
  if (o && Array.isArray(o.sessions) && o.sessions.every(s => Array.isArray(s.sets))) {
    const sessions = o.sessions.map(s => {
      const ex = {}; for (const st of s.sets) (ex[st.ex] = ex[st.ex] || { slot: st.slot || "old", ex: st.ex, kind: (+st.w || 0) > 0 ? "w" : "bw", sets: [] }).sets.push({ w: +st.w || 0, r: +st.r || 0 });
      return { id: String(s.id || uid("s")), type: s.day === "lower" ? "la" : "ua", date: s.date || iso(new Date(s.ts)), ts: +s.ts || Date.now(), exercises: Object.values(ex), notes: s.notes || "", durationMin: null };
    });
    return { plan: S.plan, settings: S.settings, sessions, weights: S.weights };
  }
  throw new Error("Not a Gym Log backup");
}
async function importFile(file) {
  try {
    const data = convertImport(JSON.parse(await file.text()));
    for (const st of STORES) await DB.clear(st);
    for (const s of data.sessions) await DB.put("sessions", s);
    for (const w of data.weights) if (w && w.date && +w.kg) await DB.put("weights", { date: w.date, kg: +w.kg });
    await DB.put("meta", data.plan, "plan"); await DB.put("meta", data.settings, "settings");
    await loadAll(); markDirty(); render(); toast(`Imported ${data.sessions.length} sessions`);
  } catch (e) { toast("Import failed: " + (e.message || e)); }
}

/* ================= Google Drive backup =================
   No server: the browser gets a short-lived access token from Google (OAuth implicit flow, full-page
   redirect, which works inside a home-screen app) and saves one JSON file in Drive's hidden app folder.
   Scope drive.appdata = this app can only see its own files, nothing else in your Drive. */
const GD = { SCOPE: "https://www.googleapis.com/auth/drive.appdata", FILE: "gymlog-backup.json", SNAP: "gymlog-week-", KEEP: 8, busy: false, t: null };
const gGet = k => { try { return JSON.parse(localStorage.getItem("gl-g-" + k)); } catch (e) { return null; } };
const gSet = (k, v) => { try { v == null ? localStorage.removeItem("gl-g-" + k) : localStorage.setItem("gl-g-" + k, JSON.stringify(v)); } catch (e) {} };
const gToken = () => { const t = gGet("token"); return t && t.exp > Date.now() ? t.t : null; };
const gRedirect = () => location.origin + location.pathname.replace(/index\.html$/, "");
const gClient = () => (S.settings.gClientId || "").trim();

function gConnect(pending) {
  if (DEMO) return toast("Drive backup is off in demo mode");
  if (!gClient()) { go("plan"); return toast("Add your Google Client ID first"); }
  if (!navigator.onLine) return toast("You're offline");
  const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
  gSet("state", state); gSet("pending", pending || "backup");
  const q = new URLSearchParams({ client_id: gClient(), redirect_uri: gRedirect(), response_type: "token", scope: GD.SCOPE, include_granted_scopes: "true", state });
  location.href = "https://accounts.google.com/o/oauth2/v2/auth?" + q;
}
/* Runs first on boot: picks the token out of the #fragment Google sends back. */
function cleanAuthHash() { if (/access_token|error=/.test(location.hash)) try { history.replaceState(null, "", location.pathname + location.search); } catch (e) { location.hash = ""; } }
function readAuthRedirect() {
  const hash = location.hash.slice(1); if (!/(^|&)(access_token|error)=/.test(hash)) return null;
  const p = new URLSearchParams(hash), state = gGet("state"), pending = gGet("pending");
  gSet("state", null); gSet("pending", null);
  cleanAuthHash(); S.tab = "plan";
  if (!state || p.get("state") !== state) return { error: "Sign-in check failed. Try again." };
  if (p.get("error")) return { error: p.get("error") === "access_denied" ? "Google access was cancelled" : "Google sign-in error: " + p.get("error") };
  if (!(p.get("scope") || "").includes("drive.appdata")) return { error: "Drive permission wasn't granted. Tick the box on Google's screen." };
  gSet("token", { t: p.get("access_token"), exp: Date.now() + (Math.max(300, +p.get("expires_in") || 3600) - 120) * 1000 });
  return { action: pending || "backup" };
}
async function afterAuth(r) {
  if (r.error) return toast(r.error);
  toast("Google Drive connected");
  if (r.action === "restore") await gRestore(); else await gBackup(true);
}
async function gFetch(url, opt = {}) {
  const tok = gToken(); if (!tok) throw new Error("auth");
  const r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: "Bearer " + tok } });
  if (r.status === 401) { gSet("token", null); throw new Error("auth"); }
  if (!r.ok) { let m = ""; try { m = (await r.json()).error?.message || ""; } catch (e) {} throw new Error(`Drive ${r.status}${m ? ": " + m : ""}`); }
  return r;
}
const gList = async q => ((await (await gFetch("https://www.googleapis.com/drive/v3/files?" + new URLSearchParams({ spaces: "appDataFolder", q, orderBy: "modifiedTime desc", pageSize: "50", fields: "files(id,name,modifiedTime,appProperties)" }))).json()).files || []);
async function gUpload(name, data, id) {
  const b = "gl" + Math.random().toString(36).slice(2), meta = { name, mimeType: "application/json", appProperties: { sessions: String(data.sessions.length), weights: String(data.weights.length) } };
  if (!id) meta.parents = ["appDataFolder"];
  const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(data)}\r\n--${b}--`;
  const url = "https://www.googleapis.com/upload/drive/v3/files" + (id ? "/" + id : "") + "?uploadType=multipart&fields=id";
  return (await (await gFetch(url, { method: id ? "PATCH" : "POST", headers: { "Content-Type": "multipart/related; boundary=" + b }, body })).json()).id;
}
/* Saves the main file plus one snapshot per week (last 8 kept), so a bad save can be undone. */
async function gBackup(manual) {
  if (GD.busy || DEMO) return; if (!gToken()) { if (manual) gConnect("backup"); return; }
  const data = backupData();
  if (!data.sessions.length && !data.weights.length) { if (manual) toast("Nothing to back up yet"); return; }
  GD.busy = true; renderIfPlan();
  try {
    const [main] = await gList(`name='${GD.FILE}'`), remoteN = +(main?.appProperties?.sessions || 0);
    if (main && remoteN > data.sessions.length && S.arm !== "goverwrite") {
      gSet("status", { warn: `Drive has ${remoteN} sessions, this phone has ${data.sessions.length}. Restore first.` });
      if (manual) { S.arm = "goverwrite"; toast("Drive has more sessions. Restore, or tap Back up again to overwrite"); }
      return;
    }
    S.arm = null;
    await gUpload(GD.FILE, data, main?.id);
    const snapName = GD.SNAP + iso(monday(new Date())) + ".json", snaps = await gList(`name contains '${GD.SNAP}'`);
    const cur = snaps.find(f => f.name === snapName); await gUpload(snapName, data, cur?.id);
    const old = snaps.filter(f => f.name !== snapName).sort((a, b) => (a.name < b.name ? 1 : -1)).slice(GD.KEEP - 1);
    for (const f of old) await gFetch("https://www.googleapis.com/drive/v3/files/" + f.id, { method: "DELETE" }).catch(() => {});
    gSet("dirty", null); gSet("status", { at: Date.now(), n: data.sessions.length, w: data.weights.length });
    if (manual) toast("Backed up to Drive");
  } catch (e) {
    if (e.message === "auth") { gSet("status", { ...(gGet("status") || {}), warn: "Sign-in expired. Tap Connect to back up." }); if (manual) gConnect("backup"); }
    else { gSet("status", { ...(gGet("status") || {}), warn: "Last backup failed: " + e.message }); if (manual) toast("Backup failed: " + e.message); }
  } finally { GD.busy = false; renderIfPlan(); }
}
/* Restore merges: adds sessions and weigh-ins from Drive that this phone doesn't have. Nothing is deleted. */
async function gRestore() {
  if (GD.busy || DEMO) return; if (!gToken()) return gConnect("restore");
  GD.busy = true; renderIfPlan();
  try {
    const [main] = await gList(`name='${GD.FILE}'`); if (!main) { toast("No backup in Drive yet"); return; }
    const d = convertImport(await (await gFetch(`https://www.googleapis.com/drive/v3/files/${main.id}?alt=media`)).json());
    const fresh = !S.sessions.length && !S.weights.length, ids = new Set(S.sessions.map(s => s.id)), dates = new Set(S.weights.map(w => w.date));
    let ns = 0, nw = 0;
    for (const s of d.sessions) if (s && s.id && !ids.has(s.id)) { await DB.put("sessions", s); ns++; }
    for (const w of d.weights) if (w && w.date && +w.kg && !dates.has(w.date)) { await DB.put("weights", { date: w.date, kg: +w.kg }); nw++; }
    if (fresh) { await DB.put("meta", d.plan, "plan"); await DB.put("meta", { ...d.settings, gClientId: S.settings.gClientId }, "settings"); }
    await loadAll(); S.arm = null; toast(ns || nw ? `Restored ${ns} sessions, ${nw} weigh-ins` : "Already up to date");
    if (ns || nw) markDirty();
  } catch (e) { e.message === "auth" ? gConnect("restore") : toast("Restore failed: " + e.message); }
  finally { GD.busy = false; render(); }
}
function gDisconnect() {
  const t = gToken(); if (t) fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(t), { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" } }).catch(() => {});
  gSet("token", null); toast("Disconnected from Drive"); render();
}
function markDirty() { if (DEMO) return; gSet("dirty", true); scheduleBackup(); }
function scheduleBackup() { clearTimeout(GD.t); GD.t = setTimeout(() => { if (gClient() && gToken() && navigator.onLine) gBackup(false); }, 2500); }
window.addEventListener("online", () => { if (gGet("dirty")) scheduleBackup(); });
function renderIfPlan() { if (S.tab === "plan" && S.loaded) render(); }
const agoTime = ms => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? "just now" : m < 60 ? m + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : Math.round(m / 1440) + " d ago"; };
function driveLine() {
  if (DEMO || !gClient()) return "";
  return gToken() ? `<p class="muted small">Backing up to Google Drive…</p>` : `<button class="btn" data-act="gconnect">Back up to Google Drive</button>`;
}
function driveCard() {
  if (DEMO) return "";
  const st = gGet("status") || {}, tok = gToken(), left = tok ? Math.max(1, Math.round((gGet("token").exp - Date.now()) / 60000)) : 0;
  if (!gClient()) return `<section class="card drive"><div class="spread"><h2>Google Drive backup</h2><span class="pill slow sm">Not set up</span></div>
    <p class="muted small">Backs up your log to a hidden folder in your own Drive. One-time setup: create a free OAuth Client ID in Google Cloud (steps in the README), then paste it here.</p>
    <span class="eyebrow">Authorized redirect URI to register</span>
    <div class="add"><input class="in" readonly value="${esc(gRedirect())}" aria-label="Redirect URI"><button type="button" class="btn" data-act="gcopy">Copy</button></div>
    <form class="add" data-form="gclient"><input class="in" name="cid" placeholder="xxxx.apps.googleusercontent.com" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="Google OAuth Client ID"><button class="btn grad">Save</button></form></section>`;
  return `<section class="card drive"><div class="spread"><h2>Google Drive backup</h2>${tok ? `<span class="pill good sm">Connected</span>` : `<span class="pill slow sm">Signed out</span>`}</div>
    <div class="dstat"><div><span class="muted small">Last backup</span><b class="num">${st.at ? agoTime(st.at) : "Never"}</b></div><div><span class="muted small">Saved</span><b class="num">${st.at ? `${st.n} session${st.n === 1 ? "" : "s"} · ${st.w} weigh-in${st.w === 1 ? "" : "s"}` : "—"}</b></div></div>
    ${st.warn ? `<div class="nudge small">${esc(st.warn)}</div>` : ""}
    ${GD.busy ? `<p class="muted small">Working…</p>` : tok
      ? `<div class="row wrap"><button class="btn grad" data-act="gbackup">${S.arm === "goverwrite" ? "Tap again to overwrite" : "Back up now"}</button><button class="btn" data-act="grestore">Restore from Drive</button></div>
         <p class="muted small">Auto-backup runs after every session and weigh-in while connected. Google sign-ins last about an hour (${left} min left); after that, tap Connect to sync.</p>`
      : `<button class="btn grad" data-act="gconnect">Connect Google Drive</button><button class="mini" data-act="grestore">Restore from Drive</button>`}
    <div class="row wrap">${tok ? `<button class="mini" data-act="gdisconnect">Disconnect</button>` : ""}<button class="mini" data-act="gclearid">${S.arm === "gclearid" ? "Tap again to remove ID" : "Change Client ID"}</button></div></section>`;
}

/* ================= events ================= */
document.querySelector("nav.tabs").addEventListener("click", e => { const b = e.target.closest("[data-tab]"); if (b) go(b.dataset.tab); });
$("#timer").addEventListener("click", e => {
  const b = e.target.closest("[data-timer]"); if (!b) return; const v = b.dataset.timer;
  if (v === "skip") return stopRest();
  T.end += +v * 1000; T.total = Math.max(1, T.total + +v); $("#timer").classList.remove("over"); tickTimer();
});
$("#sheet-bg").addEventListener("click", closeSheet);
$("#sheet").addEventListener("click", async e => {
  const a = e.target.closest("[data-act]"); if (!a) return;
  if (a.dataset.act === "closesheet") closeSheet();
  if (a.dataset.act === "gconnect") gConnect("backup");
  if (a.dataset.act === "delweight") { await DB.del("weights", a.dataset.date); S.weights = S.weights.filter(w => w.date !== a.dataset.date); markDirty(); weightSheet(); render(); }
});
$("#sheet").addEventListener("submit", async e => {
  e.preventDefault(); const f = e.target;
  if (f.dataset.form === "weightpast") { if (await saveWeight(f.date.value || todayISO(), num(f.kg.value))) { closeSheet(); render(); toast("Weigh-in saved"); } }
});

const app = $("#app");
app.addEventListener("input", e => {
  const f = e.target.dataset.f; if (!f) return;
  if (f === "notes") { S.draft.notes = e.target.value; saveDraft(); return; }
  if (f === "lift") { S.liftEx = e.target.value; render(); return; }
  const card = e.target.closest(".ex"), row = e.target.closest(".set"); if (!card || !row) return;
  const st = entryFor(slotById(card.dataset.slot)).sets[+row.dataset.i];
  st[f] = e.target.value.replace(",", "."); saveDraft();
});
app.addEventListener("change", e => { if (e.target.dataset.f === "import" && e.target.files[0]) importFile(e.target.files[0]); });
app.addEventListener("keydown", e => {
  if (e.key !== "Enter" || !e.target.matches(".set .in")) return;
  e.preventDefault(); const row = e.target.closest(".set");
  if (e.target.dataset.f === "w") row.querySelector('[data-f="r"]').focus(); else row.querySelector(".tick").click();
});
app.addEventListener("click", async e => {
  const q = s => e.target.closest(s); let el;
  if ((el = q(".type[data-type]"))) { if (S.draft.type !== el.dataset.type) { S.draft.type = el.dataset.type; saveDraft(); render(); } return; }
  if ((el = q("[data-alt]"))) { const card = el.closest(".ex"), slot = slotById(card.dataset.slot), en = entryFor(slot); if (en.ex !== el.dataset.alt) { S.draft.entries[slot.id] = { ex: el.dataset.alt, sets: Array.from({ length: slot.sets }, () => ({ w: "", r: "", done: false })) }; saveDraft(); refreshCard(card); } return; }
  if ((el = q("[data-open]"))) { const id = el.dataset.open; S.open.has(id) ? S.open.delete(id) : S.open.add(id); render(); return; }
  if ((el = q("[data-popen]"))) { S.planOpen = S.planOpen === el.dataset.popen ? null : el.dataset.popen; S.arm = null; render(); return; }
  const a = q("[data-act]"); if (!a) return;
  const act = a.dataset.act;
  if (act === "tick") { const card = a.closest(".ex"); tickSet(card, a.closest(".set")); return; }
  if (act === "addset" || act === "rmset") {
    const card = a.closest(".ex"), en = entryFor(slotById(card.dataset.slot));
    if (act === "addset") en.sets.push({ w: "", r: "", done: false }); else if (en.sets.length > 1) en.sets.pop();
    saveDraft(); refreshCard(card); return;
  }
  if (act === "finish") return finish();
  if (act === "editweight") { S.editWeight = true; render(); setTimeout(() => $('[name="kg"]')?.focus(), 30); return; }
  if (act === "addweight") return weightSheet();
  if (act === "month") { const d = +a.dataset.d, base = S.month ? parseISO(S.month) : new Date(); S.month = d === 0 ? null : iso(new Date(base.getFullYear(), base.getMonth() + d, 1)); render(); return; }
  if (act === "delsession") {
    const id = a.dataset.id; if (S.arm !== id) { S.arm = id; render(); return; }
    S.arm = null; await DB.del("sessions", id); S.sessions = S.sessions.filter(s => s.id !== id); markDirty(); toast("Session deleted"); render(); return;
  }
  if (act === "gconnect") return gConnect("backup");
  if (act === "gbackup") return gBackup(true);
  if (act === "grestore") return gRestore();
  if (act === "gdisconnect") return gDisconnect();
  if (act === "gcopy") { try { await navigator.clipboard.writeText(gRedirect()); toast("Copied"); } catch (e) { a.previousElementSibling.select(); toast("Select and copy it"); } return; }
  if (act === "gclearid") { if (S.arm !== "gclearid") { S.arm = "gclearid"; render(); return; } S.arm = null; gSet("token", null); S.settings.gClientId = ""; await saveSettings(); render(); return; }
  if (act === "aireview") return aiReview();
  if (act === "aiclear") { await saveAiKey(""); render(); toast("Key removed"); return; }
  if (act === "testsound") { beep(true); haptic(); toast("Test sound. Nothing? Check the silent switch."); return; }
  if (act === "export") return exportJSON();
  if (act === "csv") return exportCSV();
  if (act === "resetplan") { if (S.arm !== "resetplan") { S.arm = "resetplan"; render(); return; } S.arm = null; S.plan = clone(DEFAULT_PLAN); await savePlan(); render(); toast("Plan reset"); return; }
  if (act === "wipe") { if (S.arm !== "wipe") { S.arm = "wipe"; render(); return; } S.arm = null; for (const st of STORES) await DB.clear(st); await loadAll(); render(); toast("All data deleted"); return; }
  // plan editing
  const t = a.dataset.type, list = t && S.plan[t];
  if (act === "mv") { const i = +a.dataset.i, j = i + +a.dataset.d; [list[i], list[j]] = [list[j], list[i]]; await savePlan(); render(); return; }
  if (act === "rmslot") { if (S.arm !== "rm" + a.dataset.id) { S.arm = "rm" + a.dataset.id; render(); return; } S.arm = null; S.plan[t] = list.filter(s => s.id !== a.dataset.id); S.planOpen = null; await savePlan(); render(); return; }
  if (act === "rmopt") { const sl = list.find(s => s.id === a.dataset.id); sl.options.splice(+a.dataset.j, 1); await savePlan(); render(); return; }
  if (act === "addopt") { const sl = list.find(s => s.id === a.dataset.id), inp = a.closest(".pedit").querySelector('[name="newopt"]'), v = inp.value.trim().replace(/\s+/g, " "); if (!v) return; if (sl.options.some(o => o.toLowerCase() === v.toLowerCase())) return toast("Already there"); sl.options.push(v); await savePlan(); render(); return; }
});
app.addEventListener("submit", async e => {
  e.preventDefault(); const f = e.target, form = f.dataset.form;
  if (form === "weight") { if (await saveWeight(todayISO(), num(f.kg.value))) { S.editWeight = false; render(); toast("Weigh-in logged"); haptic(); } return; }
  if (form === "aikey") {
    const v = f.key.value.trim(); if (!v) return toast("Paste your API key first");
    await saveAiKey(v); render(); toast("Key saved on this device"); return;
  }
  if (form === "gclient") {
    const v = f.cid.value.trim(); if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(v)) return toast("That doesn't look like a Client ID");
    S.settings.gClientId = v; await saveSettings(); render(); toast("Saved. Now tap Connect"); return;
  }
  if (form === "settings") {
    const g = num(f.goalKg.value), r = num(f.rate.value), w = Math.round(num(f.weeklyTarget.value));
    S.settings = { ...S.settings, name: f.name.value.trim().slice(0, 30), goalKg: g > 30 ? g : S.settings.goalKg, rate: r > 0 && r < 3 ? r : S.settings.rate, weeklyTarget: w >= 1 && w <= 14 ? w : S.settings.weeklyTarget, sound: f.sound ? f.sound.checked : S.settings.sound, vibrate: f.vibrate ? f.vibrate.checked : S.settings.vibrate };
    await saveSettings(); render(); toast("Settings saved"); return;
  }
  if (form === "addslot") {
    const name = f.name.value.trim().replace(/\s+/g, " "); if (!name) return;
    const t = f.dataset.type, sl = X(uid(t), [name], 3, 8, 12, 90); S.plan[t].push(sl); S.planOpen = t + ":" + sl.id; await savePlan(); render(); return;
  }
  if (form === "slot") {
    const sl = S.plan[f.dataset.type].find(s => s.id === f.dataset.id), int = (v, d, lo, hi) => { const x = Math.round(num(v)); return x >= lo && x <= hi ? x : d; };
    sl.sets = int(f.sets.value, sl.sets, 1, 10); sl.lo = int(f.lo.value, sl.lo, 1, 200); sl.hi = Math.max(sl.lo, int(f.hi.value, sl.hi, 1, 200));
    sl.rest = int(f.rest.value, sl.rest, 10, 600); const inc = num(f.inc.value); sl.inc = inc > 0 && inc <= 50 ? inc : sl.inc;
    sl.kind = ["w", "bw", "dist"].includes(f.kind.value) ? f.kind.value : sl.kind; sl.note = f.note.value.trim().slice(0, 120);
    await savePlan(); S.planOpen = null; render(); toast("Saved"); return;
  }
});

/* ================= demo data (?demo) ================= */
function seedDemo() {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const end = parseISO(todayISO()), start = addDays(end, -70); let ti = 0;
  const base = { "Pull-ups": [0, 0, 4], "Barbell bench press": [60, 70], "Barbell row": [50, 60], "Seated DB shoulder press": [16, 20], "DB lateral raise": [8, 10], "EZ-bar curl": [25, 30], "Triceps pushdown": [25, 32.5], "Ab wheel rollout": [0, 0],
    "Back squat": [70, 90], "Romanian deadlift": [70, 90], "Bulgarian split squat": [12, 16], "Leg curl": [35, 45], "Standing calf raise": [60, 75], "Hanging knee raise": [0, 0],
    "Lat pulldown (neutral)": [50, 60], "Incline DB press": [20, 26], "Seated cable row": [50, 62.5], "Cable lateral raise": [5, 7.5], "Pec deck": [40, 50], "Face pull": [20, 27.5], "Incline DB curl": [10, 12], "Overhead triceps extension": [20, 25], "Pallof press": [15, 20],
    "Deadlift": [100, 125], "Barbell hip thrust": [80, 110], "Leg press (feet high)": [120, 160], "Nordic curl negatives": [0, 0], "Cable kickback": [10, 15], "Farmer's carry": [24, 30], "Cable crunch": [30, 40] };
  for (let d = start; d < end; d = addDays(d, 1)) {
    const dow = (d.getDay() + 6) % 7; if (![0, 1, 3, 5].includes(dow) || rnd() < 0.15) continue;
    const type = ORDER[ti++ % 4], f = (d - start) / (end - start);
    const exercises = DEFAULT_PLAN[type].map(sl => {
      const ex = sl.options[0], [a, b] = base[ex] || [20, 30], w = Math.round((a + (b - a) * f) / sl.inc) * sl.inc;
      return { slot: sl.id, ex, kind: sl.kind, sets: Array.from({ length: sl.sets }, (_, i) => ({ w: sl.kind === "bw" ? 0 : w, r: sl.kind === "bw" && /Pull/.test(ex) ? 2 + Math.round(f * 4) - (i > 1 ? 1 : 0) : Math.max(sl.lo, sl.hi - (rnd() < 0.5 ? 1 : 0) - (i > 1 ? 1 : 0)) })) };
    });
    const ts = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 18, 10).getTime();
    S.sessions.unshift({ id: "demo" + ts, type, date: iso(d), ts, exercises, notes: rnd() < 0.15 ? "Felt strong today." : "", durationMin: 55 + Math.round(rnd() * 20) });
  }
  for (let d = start, i = 0; d <= end; d = addDays(d, 1), i++) if (rnd() > 0.12) S.weights.push({ date: iso(d), kg: r1(91 - i * 0.075 + (rnd() - 0.5) * 1.2) });
  S.draft = newDraft(nextType());
}

/* ================= boot ================= */
(async function boot() {
  const pending = readAuthRedirect();
  if (TABS.includes(location.hash.slice(1))) try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
  render();
  await openStorage();
  try { await loadAll(); } catch (e) { S.plan = clone(DEFAULT_PLAN); }
  try { S.aiKey = (await DB.get("meta", "aiKey")) || null; } catch (e) { S.aiKey = null; }
  if (DEMO) seedDemo();
  S.loaded = true; ensureDraft(); render(); setInterval(tickClock, 1000);
  if (pending) { cleanAuthHash(); setTimeout(cleanAuthHash, 300); afterAuth(pending); } else if (gGet("dirty")) scheduleBackup();
  if ("serviceWorker" in navigator && location.protocol === "https:" && !DEMO) navigator.serviceWorker.register("sw.js").catch(() => {});
})();
