(() => {
"use strict";
const $ = i => document.getElementById(i);
const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v) } catch (e) {} return null; };
const today = () => { const d = new Date(); return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); };

/* ---------- Settings & saved data ---------- */
let sound = ls("bd2-sound") !== "0", music = ls("bd2-music") !== "0";
let ghost = ls("bd3-ghost") !== "0", vib = ls("bd3-vib") !== "0", lefty = ls("bd3-lefty") === "1";
let sdkReady = false, adActive = false, playing = false, gamesSinceAd = 0;

/* Best scores are tracked per mode so Zen/Sprint/Daily never overwrite Marathon. */
const best = {
  m_easy: +ls("bd3-anon-easy") || 0, m_normal: +ls("bd3-anon-normal") || 0, m_hard: +ls("bd3-anon-hard") || 0,
  zen: 0, sprint: 0, daily: { d: 0, s: 0 }
};
let ach = {};
const ACH = [
  { id: "first",    name: "First Drop",    desc: "Play your first game",   check: s => s.games >= 1 },
  { id: "lines100", name: "Line Clearer",  desc: "Clear 100 lines",        check: s => s.lines >= 100 },
  { id: "quad",     name: "Quad Clear",    desc: "Clear 4 lines at once",  check: s => s.quads >= 1 },
  { id: "combo5",   name: "Combo Master",  desc: "Reach a 5× combo",       check: s => s.bestCombo >= 5 },
  { id: "score5k",  name: "High Roller",   desc: "Score 5,000 in a run",   check: s => s.score >= 5000 },
  { id: "sprint",   name: "Sprinter",      desc: "Finish Sprint mode",     check: s => s.sprintWins >= 1 }
];

function merge(d) {
  if (!d || typeof d !== "object") return;
  if (d.best) {
    ["m_easy", "m_normal", "m_hard", "zen"].forEach(k => best[k] = Math.max(best[k], +d.best[k] || 0));
    if (d.best.sprint && (!best.sprint || d.best.sprint < best.sprint)) best.sprint = +d.best.sprint;
    if (d.best.daily && d.best.daily.d === today()) {
      const cur = best.daily.d === today() ? best.daily.s : 0;
      best.daily = { d: today(), s: Math.max(cur, +d.best.daily.s || 0) };
    }
  }
  if (d.stats) {
    const s = d.stats, c = BD.stats;
    ["games", "lines", "bestCombo", "time", "sprintWins"].forEach(k => c[k] = Math.max(c[k] || 0, +s[k] || 0));
    c.quads = Math.max(c.quads || 0, +s.quads || +s.tetrises || 0);
  }
  if (d.ach) Object.assign(ach, d.ach);
}
function snapshot() { return { best, stats: BD.stats, ach }; }
function persist() {
  const data = JSON.stringify(snapshot());
  ls("bd4-save", data); ls("bd4-mode", BD.mode); ls("bd4-diff", BD.mdiff);
  if (sdkReady) try { CrazyGames.SDK.data.setItem("bd_save", data) } catch (e) {}
}
function saveBest(o) {
  let beat = false;
  if (o.mode === "sprint") {
    if (o.win && (!best.sprint || o.time < best.sprint)) { best.sprint = Math.round(o.time); beat = true }
  } else if (o.mode === "daily") {
    if (best.daily.d !== today()) best.daily = { d: today(), s: 0 };
    if (o.score > best.daily.s) { best.daily.s = o.score; beat = true }
  } else {
    const k = o.mode === "zen" ? "zen" : "m_" + o.diff;
    if (o.score > best[k]) { best[k] = o.score; beat = true }
  }
  return beat;
}
function getBest(mode, diff) {
  if (mode === "sprint") return best.sprint;
  if (mode === "daily") return best.daily.d === today() ? best.daily.s : 0;
  return best[mode === "zen" ? "zen" : "m_" + diff] || 0;
}

/* ---------- Audio (muted while ads run) ---------- */
let actx = null, bgmTimer = null, bgmStep = 0;
function audioResume() {
  if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)() } catch (e) {} }
  if (actx && actx.state === "suspended") actx.resume();
}
function tone(f, d, type, v, f2, delay = 0) {
  if (!sound || adActive || !actx) return;
  try {
    const t = actx.currentTime + delay, o = actx.createOscillator(), g = actx.createGain();
    o.type = type || "sine"; o.frequency.setValueAtTime(f, t);
    if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + d);
    g.gain.setValueAtTime(v || .06, t); g.gain.exponentialRampToValueAtTime(.001, t + d);
    o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + d);
  } catch (e) {}
}
function sfx(name) {
  audioResume();
  if (name === "move") tone(280, .03, "sine", .03);
  else if (name === "rotate") tone(520, .04, "square", .03);
  else if (name === "lock") tone(150, .06, "sine", .06);
  else if (name === "hold") tone(380, .06, "sine", .05);
  else if (name === "hard") tone(200, .1, "triangle", .1, 90);
  else if (name === "clear") { tone(440, .15, "triangle", .08, 700); tone(660, .12, "triangle", .05, 880, .05) }
  else if (name === "quad") [440, 550, 660, 880].forEach((f, i) => tone(f, .18, "triangle", .08, 1200, .05 * i));
  else if (name === "over") tone(320, .7, "sawtooth", .07, 70);
}
function startBgm() {
  if (bgmTimer || !music || !sound || adActive || !actx) return;
  const notes = [110, 164.81, 196, 220, 261.63, 220, 196, 164.81];
  bgmTimer = setInterval(() => {
    if (!music || !sound || adActive || !actx || BD.getState() !== "play") return;
    const f = notes[bgmStep % notes.length];
    tone(f, .35, "sine", .025, f * .99);
    if (bgmStep % 2 === 0) tone(f * 2, .2, "triangle", .012);
    bgmStep++;
  }, 380);
}
function stopBgm() { if (bgmTimer) { clearInterval(bgmTimer); bgmTimer = null } }

/* ---------- CrazyGames SDK ---------- */
async function initSDK() {
  try {
    if (window.CrazyGames && CrazyGames.SDK) {
      await CrazyGames.SDK.init();
      sdkReady = true;
      try { CrazyGames.SDK.game.loadingStart() } catch (e) {}
      try {
        const cloud = await CrazyGames.SDK.data.getItem("bd_save");
        if (cloud) { merge(JSON.parse(cloud)); ls("bd4-save", JSON.stringify(snapshot())) }
      } catch (e) {}
      try { CrazyGames.SDK.game.loadingStop() } catch (e) {}
    }
  } catch (e) { sdkReady = false }
}
function gameplayStart() {
  if (!playing) { playing = true; if (sdkReady) try { CrazyGames.SDK.game.gameplayStart() } catch (e) {} }
  startBgm();
}
function gameplayStop() {
  if (playing) { playing = false; if (sdkReady) try { CrazyGames.SDK.game.gameplayStop() } catch (e) {} }
  stopBgm(); persist();
}
function happy() { if (sdkReady) try { CrazyGames.SDK.game.happytime() } catch (e) {} }
function requestMidroll() {
  gamesSinceAd++;
  if (gamesSinceAd < 3 || !sdkReady) return;
  gamesSinceAd = 0;
  try {
    CrazyGames.SDK.ad.requestAd("midroll", {
      adStarted: () => { adActive = true; stopBgm() },
      adFinished: () => { adActive = false },
      adError: () => { adActive = false }
    });
  } catch (e) { adActive = false }
}

/* ---------- Achievements & stats ---------- */
function checkAch(run) {
  const s = Object.assign({}, BD.stats, run);
  let changed = false;
  ACH.forEach(a => {
    if (!ach[a.id] && a.check(s)) { ach[a.id] = true; changed = true; setTimeout(() => BD.toast("🏆 " + a.name), 700) }
  });
  if (changed) persist();
}
const achCount = () => ACH.filter(a => ach[a.id]).length + "/" + ACH.length;
function box(label, val) {
  const d = document.createElement("div"), s = document.createElement("small"), b = document.createElement("b");
  s.textContent = label; b.textContent = val; d.append(s, b); return d;
}
function renderStats() {
  const S = BD.stats, g = $("stat-grid"); g.textContent = "";
  [["Games played", S.games], ["Total lines", S.lines], ["Quads", S.quads], ["Best combo", S.bestCombo],
   ["Time played", Math.round(S.time / 60000) + "m"], ["Sprint wins", S.sprintWins],
   ["Marathon best E/N/H", best.m_easy + " / " + best.m_normal + " / " + best.m_hard],
   ["Zen best", best.zen], ["Sprint best", best.sprint ? BD.fmt(best.sprint) : "–"], ["Daily best (today)", getBest("daily")]
  ].forEach(([l, v]) => g.append(box(l, v)));
}
function renderAch() {
  const ul = $("ach-list"); ul.textContent = "";
  ACH.forEach(a => {
    const li = document.createElement("li"), sp = document.createElement("span"), b = document.createElement("b"), sm = document.createElement("small");
    b.textContent = a.name; sm.textContent = a.desc; sm.style.color = "var(--mut)";
    sp.append((ach[a.id] ? "✅ " : "⬜ "), b, document.createElement("br"), sm); li.append(sp); ul.append(li);
  });
}

/* ---------- Menus ---------- */
function view(v) {
  document.querySelectorAll("#ov .vw").forEach(e => e.classList.toggle("on", e.id === "v-" + v));
  if (v === "set") syncSettingsUI();
  if (v === "stats") renderStats();
  if (v === "ach") renderAch();
}
function syncSettingsUI() {
  $("s-snd").textContent = sound ? "On" : "Off"; $("s-mus").textContent = music ? "On" : "Off";
  $("s-gh").textContent = ghost ? "On" : "Off"; $("s-vib").textContent = vib ? "On" : "Off"; $("s-lh").textContent = lefty ? "On" : "Off";
}
function show(mode) {
  const st = mode === "start", ps = mode === "pause", win = mode === "win", end = win || mode === "over", R = BD.run;
  $("ov").hidden = false;
  $("t").textContent = st ? "Block Drop" : ps ? "Paused" : win ? "Sprint Complete!" : "Game over";
  $("m").textContent = st ? "Stack, clear and survive." : ps ? "Your game is safe."
    : (win ? "Time " + BD.fmt(R.time) : "Score " + R.score.toLocaleString() + " · " + R.lines + " lines") + (R.newBest ? " · New best!" : "");
  $("diffw").hidden = ps || end;
  $("rs").hidden = !ps; $("b-home").hidden = st;
  document.querySelector(".acts .g2").hidden = end;
  $("go").textContent = st ? "Play" : ps ? "Resume" : "Play again";
  $("keys").hidden = true;
  view("main"); BD.diffUI(); $("go").focus();
}
function refreshAudio() {
  if (sound && music && BD.getState() === "play") startBgm(); else stopBgm();
  $("snd").textContent = sound ? "🔊" : "🔇"; syncSettingsUI();
}
$("go").onclick = () => { audioResume(); BD.getState() === "paused" ? BD.start() : BD.newGame() };
$("rs").onclick = () => { audioResume(); BD.newGame() };
$("b-home").onclick = () => BD.home();
$("pz").onclick = e => { e.currentTarget.blur(); BD.pause() };
$("snd").onclick = e => { e.currentTarget.blur(); sound = !sound; ls("bd2-sound", sound ? "1" : "0"); audioResume(); refreshAudio() };
$("seg").onclick = e => { const d = e.target.dataset.d; if (d && !e.target.disabled) { BD.setDiff(d); persist() } };
$("seg-mode").onclick = e => { const m = e.target.dataset.mode; if (m) { BD.setMode(m); persist() } };
document.querySelectorAll("[data-back]").forEach(b => b.onclick = () => view("main"));
$("b-set").onclick = () => view("set");
$("b-stats").onclick = () => view("stats");
$("b-ach").onclick = () => view("ach");
$("b-help").onclick = () => { $("keys").hidden = !$("keys").hidden };
$("s-snd").onclick = () => { sound = !sound; ls("bd2-sound", sound ? "1" : "0"); refreshAudio() };
$("s-mus").onclick = () => { music = !music; ls("bd2-music", music ? "1" : "0"); refreshAudio() };
$("s-gh").onclick = () => { ghost = !ghost; ls("bd3-ghost", ghost ? "1" : "0"); BD.setOpts({ ghost }); syncSettingsUI() };
$("s-vib").onclick = () => { vib = !vib; ls("bd3-vib", vib ? "1" : "0"); BD.setOpts({ vib }); syncSettingsUI() };
$("s-lh").onclick = () => { lefty = !lefty; ls("bd3-lefty", lefty ? "1" : "0"); BD.setOpts({ lefty }); syncSettingsUI() };
document.addEventListener("visibilitychange", () => { if (document.hidden) persist() });

window.BD_UI = {
  sfx, audioResume, gameplayStart, gameplayStop, happy, saveBest, getBest, checkAch, achCount, show,
  gameOver: () => { gameplayStop(); requestMidroll() }
};

/* ---------- Boot ---------- */
(async () => {
  try { merge(JSON.parse(ls("bd4-save") || "null")) } catch (e) {}
  BD.setOpts({ ghost, vib, lefty });
  const d = ls("bd4-diff"), m = ls("bd4-mode");
  if (["easy", "normal", "hard"].includes(d)) BD.setDiff(d);
  if (["marathon", "zen", "sprint", "daily"].includes(m)) BD.setMode(m);
  $("snd").textContent = sound ? "🔊" : "🔇";
  BD.begin(); show("start");
  if (!ls("bd3-tut")) { ls("bd3-tut", "1"); $("keys").hidden = false }
  await initSDK();
  BD.ui();
})();
})();