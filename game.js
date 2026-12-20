window.BD = (() => {
"use strict";
const W = 10, H = 20, S = 30, $ = i => document.getElementById(i);
const SH = [[[1,1,1,1]],[[1,1],[1,1]],[[0,1,0],[1,1,1]],[[0,1,1],[1,1,0]],[[1,1,0],[0,1,1]],[[1,0,0],[1,1,1]],[[0,0,1],[1,1,1]]];
const COL = ["#06b6d4","#eab308","#a855f7","#22c55e","#ef4444","#3b82f6","#f97316","#64748b"];
const KICK = [[0,0],[-1,0],[1,0],[0,-1],[-2,0],[2,0],[-1,-1],[1,-1]];
const CFG = {
  easy:   { base: 1500, ge: 0,  pre: 0, d: "Relaxed speed. No rising rows." },
  normal: { base: 1200, ge: 16, pre: 0, d: "Faster speed. Garbage row after 16 pieces without a clear." },
  hard:   { base: 950,  ge: 9,  pre: 4, d: "Fast speed, 4 starting garbage rows, rising every 9 pieces." }
};
const MODE_INFO = {
  zen: "Zen: relaxed speed, no garbage rows.",
  sprint: "Sprint: clear 40 lines as fast as you can (Normal speed).",
  daily: "Daily: same pieces for everyone today (UTC), 2:00 timer, no garbage."
};

const cx = $("board").getContext("2d"), hc = $("hold").getContext("2d"), nc = $("next").getContext("2d");
let mode = "marathon", mdiff = "normal", diff = "normal", ghostOn = true, vibOn = true;
let grid, cur, holdK = null, canHold, queue = [], score = 0, lines = 0, level = 1, combo = -1, b2b = false, since = 0;
let state = "idle", acc = 0, lockT = 0, lockN = 0, clr = null, newBest = false;
let dir = 0, dasT = 0, arrT = 0, softT = 0, held = { left: 0, right: 0, down: 0 }, last = 0;
let dailyLeft = 0, gameTime = 0, particles = [], shake = 0, hudTxt = "";
const stats = { games: 0, lines: 0, quads: 0, bestCombo: 0, time: 0, sprintWins: 0 };

/* Seeded RNG is used ONLY for pieces/garbage so Daily is identical for everyone. */
let rng = Math.random;
function seedRng(seed) { let s = seed >>> 0; rng = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }; }
const rint = n => Math.floor(rng() * n);

const effDiff = () => mode === "zen" ? "easy" : mode === "marathon" ? mdiff : "normal";
const fmt = ms => { const s = ms / 1000, m = s / 60 | 0; return m + ":" + (s % 60).toFixed(1).padStart(4, "0"); };
const hook = (fn, ...a) => window.BD_UI && window.BD_UI[fn] ? window.BD_UI[fn](...a) : undefined;
const sfx = n => hook("sfx", n);
const haptic = ms => { if (vibOn && navigator.vibrate) try { navigator.vibrate(ms) } catch (e) {} };

/* ---------- Core ---------- */
const bag = () => { const b = [0,1,2,3,4,5,6]; for (let i = 6; i > 0; i--) { const j = rint(i + 1); [b[i], b[j]] = [b[j], b[i]] } return b; };
const mk = k => ({ k, m: SH[k], x: (W - SH[k][0].length) / 2 | 0, y: 0 });
const hit = (m, x, y) => m.some((row, r) => row.some((v, c) => {
  if (!v) return false;
  const gx = x + c, gy = y + r;
  return gx < 0 || gx >= W || gy >= H || (gy >= 0 && grid[gy][gx]);
}));
const grounded = () => hit(cur.m, cur.x, cur.y + 1);
const rotCW = m => m[0].map((_, i) => m.map(r => r[i]).reverse());

function spawn(k) {
  while (queue.length < 5) queue.push(...bag());
  cur = mk(k == null ? queue.shift() : k);
  canHold = true; acc = 0; lockT = 0; lockN = 0; side();
  if (hit(cur.m, cur.x, cur.y)) over();
}
function resetLock() { if (grounded() && lockN < 15) { lockT = 0; lockN++ } }
function move(d) {
  if (!cur || state !== "play") return;
  if (!hit(cur.m, cur.x + d, cur.y)) { cur.x += d; resetLock(); sfx("move") }
}
function rotate(d) {
  if (!cur || state !== "play") return;
  let m = cur.m; for (let i = 0; i < (d > 0 ? 1 : 3); i++) m = rotCW(m);
  for (const [ox, oy] of KICK) if (!hit(m, cur.x + ox, cur.y + oy)) {
    cur.m = m; cur.x += ox; cur.y += oy; resetLock(); sfx("rotate"); return;
  }
}
function hard() {
  if (!cur || state !== "play") return;
  let n = 0; while (!grounded()) { cur.y++; n++ }
  score += 2 * n; shake = Math.min(10, 4 + n); sfx("hard"); haptic(15); lock();
}
function doHold() {
  if (!cur || !canHold || state !== "play") return;
  const k = cur.k;
  if (holdK == null) { holdK = k; spawn() } else { const h = holdK; holdK = k; spawn(h) }
  canHold = false; side(); sfx("hold");
}
function garbage(n) {
  if (mode === "zen" || mode === "daily") return;
  for (let i = 0; i < n; i++) {
    if (grid[0].some(Boolean)) { over(); return }
    grid.shift(); const h = rint(W);
    grid.push(Array.from({ length: W }, (_, c) => c === h ? 0 : 8));
  }
}
function emitParticles(rows) {
  rows.forEach(y => {
    for (let i = 0; i < 14; i++) particles.push({
      x: Math.random() * 300, y: y * S + S / 2,
      vx: (Math.random() - .5) * 4, vy: (Math.random() - .5) * 3 - 1,
      life: 1, col: COL[Math.floor(Math.random() * COL.length)], s: 3 + Math.floor(Math.random() * 4)
    });
  });
}
function lock() {
  cur.m.forEach((row, r) => row.forEach((v, c) => { if (v && cur.y + r >= 0) grid[cur.y + r][cur.x + c] = cur.k + 1 }));
  const rows = []; grid.forEach((r, i) => { if (r.every(Boolean)) rows.push(i) });
  const n = rows.length; cur = null; held.down = 0;
  if (n) {
    let p = [0, 100, 300, 500, 800][n] * level, tag = ["", "Single", "Double", "Triple", "Quad!"][n];
    if (n === 4) { if (b2b) { p = p * 1.5 | 0; tag = "Back-to-back Quad!" } b2b = true; stats.quads++; hook("happy") } else b2b = false;
    combo++; if (combo > 0) p += 50 * combo * level, tag += " · Combo ×" + (combo + 1);
    if (combo + 1 > stats.bestCombo) stats.bestCombo = combo + 1;
    score += p; lines += n; stats.lines += n; since = 0;
    const old = level; level = 1 + (lines / 10 | 0); if (level > old) tag += " · Level " + level;
    toast(tag); emitParticles(rows);
    shake = n >= 4 ? 12 : 5; haptic(n >= 4 ? 40 : 20); sfx(n === 4 ? "quad" : "clear");
    if (mode === "sprint" && lines >= 40) { finish(true); return }
    clr = { rows, t: 0 };
    hook("checkAch", { score }); ui(); return;
  }
  combo = -1; since++; sfx("lock");
  const ge = (mode === "marathon" || mode === "sprint") ? CFG[diff].ge : 0;
  if (ge && since >= ge) { since = 0; garbage(1); if (state === "play") { toast("Rows rising!"); shake = 4 } }
  ui(); if (state === "play") spawn();
}
function endClear() {
  const rs = clr.rows; clr = null;
  grid = grid.filter((_, i) => !rs.includes(i));
  while (grid.length < H) grid.unshift(Array(W).fill(0));
  spawn();
}
function finish(win) {
  if (state === "over") return;
  state = "over"; held = { left: 0, right: 0, down: 0 }; dir = 0;
  stats.games++; stats.time += gameTime;
  if (win) { stats.sprintWins++; hook("happy") }
  newBest = !!hook("saveBest", { mode, diff, score, time: gameTime, win });
  hook("checkAch", { score });
  hook("gameOver", { win });
  ui(); sfx(win ? "quad" : "over"); hook("show", win ? "win" : "over");
}
const over = () => finish(false);

function newGame() {
  diff = effDiff();
  grid = Array.from({ length: H }, () => Array(W).fill(0));
  score = lines = since = 0; level = 1; combo = -1; b2b = false; holdK = null; queue = []; clr = null; newBest = false;
  held = { left: 0, right: 0, down: 0 }; dir = 0; particles = []; shake = 0; gameTime = 0;
  dailyLeft = mode === "daily" ? 120000 : 0;
  if (mode === "daily") { const d = new Date(); seedRng(d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate()) }
  else rng = Math.random;
  state = "play"; $("ov").hidden = true;
  if (mode === "marathon" || mode === "sprint") garbage(CFG[diff].pre);
  spawn(); ui(); side();
  if (state === "play") hook("gameplayStart");
}
function start() {
  hook("audioResume");
  if (state === "paused") { state = "play"; $("ov").hidden = true; last = performance.now(); hook("gameplayStart") }
  else newGame();
}
function pause() {
  if (state === "play") {
    state = "paused"; held = { left: 0, right: 0, down: 0 }; dir = 0;
    hook("gameplayStop"); hook("show", "pause");
  } else if (state === "paused") start();
}
function home() {
  state = "idle"; grid = null; cur = null; clr = null; particles = [];
  held = { left: 0, right: 0, down: 0 }; dir = 0;
  score = lines = 0; level = 1; holdK = null; queue = []; gameTime = 0; dailyLeft = 0;
  hook("gameplayStop"); ui(); side(); hook("show", "start");
}

/* ---------- Input ---------- */
function press(a) {
  if (state !== "play") return;
  if (a === "left" || a === "right") { held[a] = 1; dir = a === "left" ? -1 : 1; dasT = arrT = 0; move(dir) }
  else if (a === "down") { held.down = 1; softT = 40 }
  else if (a === "cw") rotate(1); else if (a === "ccw") rotate(-1);
  else if (a === "hard") hard(); else if (a === "hold") doHold();
}
function release(a) {
  if (a === "left" || a === "right") { held[a] = 0; dir = held.left ? -1 : held.right ? 1 : 0; dasT = arrT = 0 }
  else if (a === "down") held.down = 0;
}
const KM = { ArrowLeft: "left", a: "left", ArrowRight: "right", d: "right", ArrowDown: "down", s: "down", ArrowUp: "cw", w: "cw", x: "cw", z: "ccw", " ": "hard", c: "hold", Shift: "hold" };
const key = e => e.key.length === 1 ? e.key.toLowerCase() : e.key;
addEventListener("keydown", e => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = key(e);
  if (k === "p" || k === "Escape") { e.preventDefault(); if (!e.repeat) pause(); return }
  if (KM[k] && state === "play") { e.preventDefault(); if (!e.repeat) press(KM[k]) }
});
addEventListener("keyup", e => { const a = KM[key(e)]; if (a) release(a) });
document.querySelectorAll(".pad button").forEach(b => {
  const a = b.dataset.a;
  b.addEventListener("pointerdown", e => { e.preventDefault(); press(a) });
  ["pointerup", "pointerleave", "pointercancel"].forEach(ev => b.addEventListener(ev, () => release(a)));
  b.addEventListener("contextmenu", e => e.preventDefault());
});
const wrap = $("wrap"); let g = null;
wrap.addEventListener("pointerdown", e => {
  if (e.pointerType === "mouse" || state !== "play") return;
  g = { x: e.clientX, y: e.clientY, lx: e.clientX, t: performance.now(), mv: false };
  wrap.setPointerCapture(e.pointerId);
});
wrap.addEventListener("pointermove", e => {
  if (!g) return;
  const cw = $("board").getBoundingClientRect().width / W * .8;
  while (Math.abs(e.clientX - g.lx) >= cw) { const d = e.clientX > g.lx ? 1 : -1; g.lx += d * cw; move(d); g.mv = true }
});
wrap.addEventListener("pointerup", e => {
  if (!g) return;
  const dx = e.clientX - g.x, dy = e.clientY - g.y, dt = performance.now() - g.t;
  if (!g.mv && Math.abs(dx) < 14 && Math.abs(dy) < 14 && dt < 260) press("cw");
  else if (dy > 90 && dy > Math.abs(dx) * 2 && dt < 350) press("hard");
  g = null;
});
wrap.addEventListener("pointercancel", () => g = null);
document.addEventListener("visibilitychange", () => { if (document.hidden && state === "play") pause() });

/* ---------- Render ---------- */
function cell(c, x, y, s, col) {
  const t = Math.max(2, s / 7);
  c.fillStyle = col; c.fillRect(x + 1, y + 1, s - 2, s - 2);
  c.fillStyle = "rgba(255,255,255,.3)"; c.fillRect(x + 1, y + 1, s - 2, t);
  c.fillStyle = "rgba(0,0,0,.18)"; c.fillRect(x + 1, y + s - 1 - t, s - 2, t);
}
function mini(c, k, px, py, s, a) {
  const m = SH[k], w = m[0].length * s, h = m.length * s; c.globalAlpha = a;
  m.forEach((row, r) => row.forEach((v, i) => { if (v) cell(c, px - w / 2 + i * s, py - h / 2 + r * s, s, COL[k]) }));
  c.globalAlpha = 1;
}
function side() {
  hc.clearRect(0, 0, 80, 64);
  if (holdK != null) mini(hc, holdK, 40, 32, 16, canHold ? 1 : .35);
  nc.clearRect(0, 0, 80, 190);
  queue.slice(0, 3).forEach((k, i) => mini(nc, k, 40, 32 + i * 62, 16, 1));
}
function draw() {
  const ox = shake ? (Math.random() - .5) * shake : 0, oy = shake ? (Math.random() - .5) * shake : 0;
  cx.save(); cx.translate(ox, oy); cx.clearRect(-20, -20, 340, 640);
  cx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--line");
  cx.globalAlpha = .6; cx.lineWidth = 1; cx.beginPath();
  for (let i = 1; i < W; i++) { cx.moveTo(i * S, 0); cx.lineTo(i * S, 600) }
  for (let j = 1; j < H; j++) { cx.moveTo(0, j * S); cx.lineTo(300, j * S) }
  cx.stroke(); cx.globalAlpha = 1;
  if (grid) {
    grid.forEach((row, y) => row.forEach((v, x) => { if (v) cell(cx, x * S, y * S, S, COL[v - 1]) }));
    if (clr) { cx.fillStyle = "rgba(255,255,255," + (.4 + .4 * Math.sin(clr.t / 18)) + ")"; clr.rows.forEach(y => cx.fillRect(0, y * S, 300, S)) }
    if (cur) {
      let gy = cur.y; while (ghostOn && !hit(cur.m, cur.x, gy + 1)) gy++;
      cur.m.forEach((row, r) => row.forEach((v, c) => {
        if (!v) return;
        if (ghostOn) {
          cx.globalAlpha = .16; cx.fillStyle = COL[cur.k]; cx.fillRect((cur.x + c) * S + 1, (gy + r) * S + 1, S - 2, S - 2);
          cx.globalAlpha = .7; cx.strokeStyle = COL[cur.k]; cx.lineWidth = 2; cx.strokeRect((cur.x + c) * S + 2, (gy + r) * S + 2, S - 4, S - 4);
        }
        cx.globalAlpha = 1 - .35 * Math.min(1, lockT / 500);
        cell(cx, (cur.x + c) * S, (cur.y + r) * S, S, COL[cur.k]); cx.globalAlpha = 1;
      }));
    }
  }
  particles.forEach(p => {
    p.x += p.vx; p.y += p.vy; p.vy += .15; p.life -= .025;
    if (p.life > 0) { cx.globalAlpha = p.life; cx.fillStyle = p.col; cx.fillRect(p.x, p.y, p.s, p.s); cx.globalAlpha = 1 }
  });
  particles = particles.filter(p => p.life > 0);
  cx.restore();
}
function hud() {
  let t;
  if (mode === "sprint") t = fmt(gameTime) + " · " + Math.min(lines, 40) + "/40";
  else if (mode === "daily") t = Math.max(0, Math.ceil((state === "idle" ? 120000 : dailyLeft) / 1000)) + "s left";
  else if (mode === "zen") t = "No garbage";
  else t = "Endless";
  if (t !== hudTxt) { hudTxt = t; $("mode-target").textContent = t }
}
function ui() {
  const ge = mode === "daily" ? 0 : CFG[diff].ge;
  const b = hook("getBest", mode, diff) || 0;
  $("sc").textContent = score.toLocaleString();
  $("lv").textContent = level;
  $("ln").textContent = lines;
  $("bs").textContent = mode === "sprint" ? (b ? fmt(b) : "–") : Math.max(b, score).toLocaleString();
  $("riseb").hidden = !ge || mode === "zen";
  $("rise").textContent = ge ? Math.max(0, ge - since) + " pcs" : "";
  $("mode-lbl").textContent = mode.charAt(0).toUpperCase() + mode.slice(1);
  $("ach-count").textContent = hook("achCount") || "";
  hud();
}
function diffUI() {
  document.querySelectorAll("#seg button").forEach(b => { b.classList.toggle("on", b.dataset.d === diff); b.disabled = mode !== "marathon" });
  document.querySelectorAll("#seg-mode button").forEach(b => b.classList.toggle("on", b.dataset.mode === mode));
  $("dd").textContent = MODE_INFO[mode] || CFG[diff].d;
}
function toast(t) {
  const e = $("toast"); e.textContent = t; e.classList.remove("show"); void e.offsetWidth; e.classList.add("show");
}

/* ---------- Loop (always reschedules) ---------- */
function tick(dt) {
  gameTime += dt; hud();
  if (mode === "daily") { dailyLeft -= dt; if (dailyLeft <= 0) { dailyLeft = 0; over(); return } }
  if (clr) { clr.t += dt; if (clr.t >= 240) endClear(); return }
  if (!cur) return;
  if (dir) { dasT += dt; if (dasT >= 150) { arrT += dt; while (arrT >= 40) { arrT -= 40; move(dir) } } }
  if (held.down) {
    softT += dt; let sd = false;
    while (softT >= 40) { softT -= 40; if (!grounded()) { cur.y++; score++; acc = 0; sd = true } }
    if (sd) ui();
  }
  if (!grounded()) {
    acc += dt;
    const iv = Math.max(70, CFG[diff].base * Math.pow(.89, level - 1));
    while (acc >= iv && !grounded()) { acc -= iv; cur.y++ }
  } else { lockT += dt; if (lockT >= 500) lock() }
}
function loop(t) {
  const dt = Math.min(50, t - last); last = t;
  if (shake > 0) shake = Math.max(0, shake - dt * .04);
  if (state === "play") tick(dt);
  draw(); requestAnimationFrame(loop);
}

/* ---------- API ---------- */
function setMode(m) { mode = m; diff = effDiff(); diffUI(); ui() }
function setDiff(d) { mdiff = d; diff = effDiff(); diffUI(); ui() }
function setOpts(o) {
  if (o.ghost !== undefined) ghostOn = o.ghost;
  if (o.vib !== undefined) vibOn = o.vib;
  if (o.lefty !== undefined) $("pad").classList.toggle("lefty", o.lefty);
}
function begin() { requestAnimationFrame(t => { last = t; loop(t) }) }
return {
  setMode, setDiff, setOpts, begin, ui, side, diffUI, toast, start, pause, newGame, home, fmt,
  getState: () => state,
  get diff() { return diff }, get mdiff() { return mdiff }, get mode() { return mode },
  get score() { return score }, get stats() { return stats },
  get run() { return { score, lines, time: gameTime, newBest } }
};
})();