// app.js -- user interface of the ising-finite simulator: controls, scan, plots, data table.
// The simulation itself runs in js/worker.js (or on the main thread if workers are unavailable).
(function () {
'use strict';
const C = IsingCore;
const $ = id => document.getElementById(id);
const NLIST = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28, 32, 40, 48, 56, 64, 80, 96, 128];
const SPEEDS = [1, 3, 10, 30, 100, 300, 1000, Infinity];
const STORE = 'ising-reversal-v1';
const RANGES = { J: [0.5, 2, 2], h: [-0.2, 0.2, 3], T: [0.5, 4, 2], theta: [0.3, 0.9, 2] };   // min, max, digits shown
const RAMPS = {
  N: { light: ['#84b9f3', '#6aabf1', '#519ced', '#338ced', '#257de0', '#2370cd', '#1b64be', '#1757ac', '#0f4a96', '#0e3d7e'],
       dark:  ['#1757ac', '#1b64be', '#2370cd', '#257de0', '#338ced', '#519ced', '#6aabf1', '#84b9f3', '#9dc8f7', '#b6d5f8', '#cce3fd'] },
  T: { light: ['#ff9a67', '#ff843f', '#f17730', '#e36a1f', '#d55d05', '#c35401', '#b14c03', '#a04401', '#8e3c02', '#7e3400', '#6d2c01'],
       dark:  ['#a04401', '#b14c03', '#c35401', '#d55d05', '#e36a1f', '#f17730', '#ff843f', '#ff9a67', '#feae87', '#ffc1a3', '#ffd4bf'] }
};

// ---------------------------------------------------------------- state
let params = { J: 1, h: 0, T: 2, N: 14, dyn: 'metropolis', theta: 0.7 };
let speedIdx = SPEEDS.length - 1, running = true, scanning = false, scanStopped = false, showGuide = true;
let records = [], frame = null, frameNew = false, dataNew = true, plotsDirty = true;
let theme = {};

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const validRecord = r => r && ['J', 'h', 'theta', 'N', 'T', 'tP', 'tM', 'nPM', 'nMP'].every(k => Number.isFinite(r[k]))
  && (r.dyn === 'metropolis' || r.dyn === 'glauber') && r.N >= 3 && r.N <= 512 && r.T > 0;
const cleanRecord = r => ({ J: +r.J, h: +r.h, dyn: r.dyn, theta: +r.theta, N: Math.round(r.N), T: +r.T,
  tP: +r.tP, tM: +r.tM, nPM: Math.round(r.nPM), nMP: Math.round(r.nMP), capped: !!r.capped });

(function restore() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { saved = null; }
  if (!saved || typeof saved !== 'object') return;
  const p = saved.params || {};
  for (const k of ['J', 'h', 'T', 'theta']) if (Number.isFinite(p[k])) params[k] = clamp(p[k], RANGES[k][0], RANGES[k][1]);
  if (Number.isFinite(p.N)) params.N = clamp(Math.round(p.N), 4, 128);
  if (p.dyn === 'glauber' || p.dyn === 'metropolis') params.dyn = p.dyn;
  if (Array.isArray(saved.records)) records = saved.records.filter(validRecord).map(cleanRecord);
  if (Number.isInteger(saved.speedIdx)) speedIdx = clamp(saved.speedIdx, 0, SPEEDS.length - 1);
  if (typeof saved.showGuide === 'boolean') showGuide = saved.showGuide;
  if (saved.scan && typeof saved.scan === 'object') {
    for (const id of ['sc_N', 'sc_T0', 'sc_T1', 'sc_nT', 'sc_flips', 'sc_secs'])
      if (typeof saved.scan[id] === 'string' && saved.scan[id].length < 200) $(id).value = saved.scan[id];
  }
})();
let saveTimer = null;
function saveNow() {
  saveTimer = null;
  const scan = {};
  for (const id of ['sc_N', 'sc_T0', 'sc_T1', 'sc_nT', 'sc_flips', 'sc_secs']) scan[id] = $(id).value;
  try { localStorage.setItem(STORE, JSON.stringify({ params, records, speedIdx, showGuide, scan })); } catch (e) { /* storage unavailable */ }
}
function saveSoon() { if (!saveTimer) saveTimer = setTimeout(saveNow, 2500); }
addEventListener('pagehide', saveNow);

// ---------------------------------------------------------------- engine host
let host = null, gotFrame = false, hostKind = '';
function onMsg(m) {
  if (m.type === 'frame') { gotFrame = true; frame = m; frameNew = true; }
  else if (m.type === 'data') { records = m.records; dataNew = true; }
}
function initMsg() { return { type: 'init', params, speed: SPEEDS[speedIdx], running, records }; }
function startLocal() {
  hostKind = 'main thread';
  const actor = C.createActor(onMsg, { now: () => performance.now(), budgetMs: 8, seed: (Date.now() ^ (Math.random() * 4294967296)) >>> 0 });
  host = { post: m => actor.receive(m) };
  host.post(initMsg());
  $('foot').textContent = 'Engine running on the main thread (Web Worker unavailable).';
}
function startHost() {
  let w = null, dead = false;
  const fallback = () => { if (dead || gotFrame) return; dead = true; try { w && w.terminate(); } catch (e) {} startLocal(); };
  try {
    w = new Worker('js/worker.js');
    w.onmessage = e => { if (!dead) onMsg(e.data); };
    w.onerror = fallback;
    hostKind = 'worker';
    host = { post: m => w.postMessage(m) };
    host.post(initMsg());
    setTimeout(fallback, 2500);
  } catch (e) { fallback(); }
}

// ---------------------------------------------------------------- formatting
const SUP = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
const supStr = e => String(e).split('').map(ch => SUP[ch]).join('');
function sci(x, digits) {            // 1234 -> "1,234", 7.51e5 -> "7.51 x 10^5"
  if (!Number.isFinite(x)) return '–';
  digits = digits || 3;
  if (x < 1e4) return x >= 100 ? Math.round(x).toLocaleString('en-US') : x.toPrecision(digits);
  let e = Math.floor(Math.log10(x)), m = x / Math.pow(10, e);
  if (+m.toFixed(digits - 1) >= 10) { m /= 10; e++; }
  return m.toFixed(digits - 1) + ' × 10' + supStr(e);
}
function compact(x) {                // axis labels: 1.5k, 20M
  if (x === 0) return '0';
  const u = [[1e12, 'T'], [1e9, 'G'], [1e6, 'M'], [1e3, 'k']];
  for (const [v, s] of u) if (x >= v) return +(x / v).toPrecision(3) + s;
  return String(+x.toPrecision(3));
}
const flips = r => r.nPM + r.nMP, tobs = r => r.tP + r.tM;
function fmtNum(v, dg) { const s = v.toFixed(4).replace(/0+$/, ''); return (s.length - s.indexOf('.') - 1) < dg ? v.toFixed(dg) : s; }

// ---------------------------------------------------------------- controls
function onParam(name) {
  if (scanning) return;
  host.post({ type: 'params', params: { [name]: params[name] } });
  updateRegime(); plotsDirty = true; saveSoon();
}
function bindSlider(name) {
  const [mn, mx, dg] = RANGES[name], s = $('s_' + name), n = $('n_' + name);
  const show = from => { if (from !== 's') s.value = params[name]; if (from !== 'n') n.value = fmtNum(params[name], dg); };
  s.addEventListener('input', () => { params[name] = +(+s.value).toFixed(4); show('s'); onParam(name); });
  n.addEventListener('change', () => {
    const v = parseFloat(n.value);
    if (Number.isFinite(v)) { params[name] = +clamp(v, mn, mx).toFixed(4); show(''); onParam(name); } else show('');
  });
  show('');
}
function nearestNIndex(N) { let b = 0; for (let i = 1; i < NLIST.length; i++) if (Math.abs(NLIST[i] - N) < Math.abs(NLIST[b] - N)) b = i; return b; }
function showN() { $('s_N').value = nearestNIndex(params.N); $('n_N').value = params.N; }
function updateRegime() {
  const [mn, mx] = RANGES.T, tc = C.Tc(params.J), f = clamp((tc - mn) / (mx - mn), 0, 1) * 100;
  $('reg_fill').style.width = f + '%';
  $('reg_tick').style.left = f + '%';
  const lbl = $('reg_lbl');
  lbl.textContent = 'ordered below Tc = ' + tc.toFixed(3);
  lbl.style.left = f + '%';
  lbl.classList.toggle('left', f > 55);
}
function setRunning(on) { running = on; $('b_run').textContent = on ? 'Pause' : 'Run'; }
function lockControls(lock) {
  for (const id of ['s_J', 'n_J', 's_h', 'n_h', 's_T', 'n_T', 's_N', 'n_N', 's_dyn', 's_theta', 'n_theta', 's_speed', 'b_run', 'b_reset',
    'sc_N', 'sc_T0', 'sc_T1', 'sc_nT', 'sc_flips', 'sc_secs', 'b_clear']) $(id).disabled = lock;
}
function initControls() {
  for (const k of ['J', 'h', 'T', 'theta']) bindSlider(k);
  $('s_N').max = NLIST.length - 1; showN();
  $('s_N').addEventListener('input', () => { params.N = NLIST[+$('s_N').value]; $('n_N').value = params.N; onParam('N'); });
  $('n_N').addEventListener('change', () => {
    const v = parseInt($('n_N').value, 10);
    if (Number.isFinite(v)) { params.N = clamp(v, 4, 128); showN(); onParam('N'); } else showN();
  });
  $('s_dyn').value = params.dyn;
  $('s_dyn').addEventListener('change', () => { params.dyn = $('s_dyn').value; onParam('dyn'); });
  const showSpeed = () => { const v = SPEEDS[speedIdx]; $('o_speed').textContent = v === Infinity ? 'max' : v + (v === 1 ? ' sweep/frame' : ' sweeps/frame'); };
  $('s_speed').value = speedIdx; showSpeed();
  $('s_speed').addEventListener('input', () => { speedIdx = +$('s_speed').value; showSpeed(); host.post({ type: 'speed', value: SPEEDS[speedIdx] }); saveSoon(); });
  $('b_run').addEventListener('click', () => { setRunning(!running); host.post({ type: 'run', on: running }); });
  $('b_reset').addEventListener('click', () => host.post({ type: 'reset' }));
  $('c_guide').checked = showGuide;
  $('c_guide').addEventListener('change', () => { showGuide = $('c_guide').checked; plotsDirty = true; saveSoon(); });
  setRunning(running); updateRegime();
}

// ---------------------------------------------------------------- scan
function scanConfig() {
  const Ns = Array.from(new Set($('sc_N').value.split(/[\s,;]+/).map(v => parseInt(v, 10)).filter(v => Number.isFinite(v) && v >= 4 && v <= 128))).sort((a, b) => a - b);
  const t0 = parseFloat($('sc_T0').value), t1 = parseFloat($('sc_T1').value);
  const nT = clamp(parseInt($('sc_nT').value, 10) || 1, 1, 40);
  const target = clamp(parseInt($('sc_flips').value, 10) || 1, 1, 100000);
  const maxSeconds = clamp(parseFloat($('sc_secs').value) || 1, 1, 3600);
  if (!Ns.length) return { error: 'Enter at least one N between 4 and 128.' };
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || t0 <= 0 || t1 <= 0) return { error: 'Enter the temperature range.' };
  const lo = Math.min(t0, t1), hi = Math.max(t0, t1), tc = C.Tc(params.J);
  let Ts = [];
  for (let i = 0; i < nT; i++) Ts.push(+(nT === 1 ? lo : lo + (hi - lo) * i / (nT - 1)).toFixed(4));
  Ts = Array.from(new Set(Ts));
  const below = Ts.filter(T => T < tc);
  if (!below.length) return { error: 'Every scan temperature is at or above Tc = ' + tc.toFixed(3) + '. Lower the range.' };
  return { Ns, Ts: below, target, maxSeconds, skipped: Ts.length - below.length };
}
function describeScan() {
  if (scanning) return;
  const c = scanConfig();
  if (c.error) { $('scan_status').textContent = c.error; return; }
  const pts = c.Ns.length * c.Ts.length, mins = pts * c.maxSeconds / 60;
  $('scan_status').textContent = pts + ' points, at most ' + (mins < 1 ? Math.round(mins * 60) + ' s' : mins.toFixed(mins < 10 ? 1 : 0) + ' min')
    + (c.skipped ? ' (' + c.skipped + ' temperature' + (c.skipped > 1 ? 's' : '') + ' at or above Tc skipped)' : '') + '. Points that already have enough flips are skipped.';
}
function initScan() {
  for (const id of ['sc_N', 'sc_T0', 'sc_T1', 'sc_nT', 'sc_flips', 'sc_secs']) $(id).addEventListener('input', () => { describeScan(); saveSoon(); });
  $('b_scan').addEventListener('click', () => {
    if (scanning) { scanStopped = true; host.post({ type: 'scanStop' }); return; }
    const c = scanConfig();
    if (c.error) { $('scan_status').textContent = c.error; return; }
    scanning = true; scanStopped = false; lockControls(true); $('b_scan').textContent = 'Stop scan';
    host.post({ type: 'scanStart', Ns: c.Ns, Ts: c.Ts, target: c.target, maxSeconds: c.maxSeconds });
  });
  describeScan();
}
function syncScan(f) {
  if (f.scan) {
    if (!scanning) { scanning = true; lockControls(true); $('b_scan').textContent = 'Stop scan'; }
    if (params.N !== f.P.N || params.T !== f.P.T) {
      params.N = f.P.N; params.T = f.P.T; showN();
      $('s_T').value = params.T; $('n_T').value = fmtNum(params.T, 2); plotsDirty = true;
    }
    const n = f.rec ? flips(f.rec) : 0;
    $('scan_status').textContent = 'Point ' + (f.scan.i + 1) + ' of ' + f.scan.total + ': N = ' + f.P.N + ', T = ' + f.P.T.toFixed(3)
      + ', ' + n + ' of ' + f.scan.target + ' flips, ' + Math.floor(f.scan.elapsed / 1000) + ' s of ' + Math.round(f.scan.maxMs / 1000) + ' s';
    $('scan_prog').style.width = (100 * f.scan.i / f.scan.total).toFixed(1) + '%';
  } else if (scanning) {
    scanning = false; lockControls(false); $('b_scan').textContent = 'Start scan';
    setRunning(f.running); $('scan_prog').style.width = '0';
    $('scan_status').textContent = scanStopped ? 'Scan stopped.' : 'Scan finished.';
    plotsDirty = true; saveSoon();
  }
}

// ---------------------------------------------------------------- theme
function readTheme() {
  const cs = getComputedStyle(document.documentElement), g = k => cs.getPropertyValue(k).trim();
  theme = { dark: g('--scheme') === 'dark', surface: g('--surface'), ink: g('--ink'), ink2: g('--ink-2'), line: g('--line'),
    axis: g('--axis'), accent: g('--accent'), up: g('--spin-up'), down: g('--spin-down') };
  theme.upRGB = hexRGB(theme.up); theme.downRGB = hexRGB(theme.down);
}
function hexRGB(h) { return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); }
function rampColor(kind, t) {
  const stops = RAMPS[kind][theme.dark ? 'dark' : 'light'];
  const x = clamp(t, 0, 1) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), f = x - i;
  const a = hexRGB(stops[i]), b = hexRGB(stops[i + 1]);
  return 'rgb(' + a.map((v, k) => Math.round(v + f * (b[k] - v))).join(',') + ')';
}

// ---------------------------------------------------------------- lattice and trace (canvas)
const off = document.createElement('canvas');
function drawLattice(f) {
  const N = f.N, cv = $('lat');
  if (cv.width !== N) { cv.width = N; cv.height = N; }
  const ctx = cv.getContext('2d'), img = ctx.createImageData(N, N), d = img.data, s = f.spins, u = theme.upRGB, dn = theme.downRGB;
  for (let i = 0, j = 0; i < s.length; i++, j += 4) {
    const c = s[i] > 0 ? u : dn;
    d[j] = c[0]; d[j + 1] = c[1]; d[j + 2] = c[2]; d[j + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}
function fitCanvas(cv) {
  const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}
function niceStep(span, target) {
  const raw = span / target, p = Math.pow(10, Math.floor(Math.log10(raw))), r = raw / p;
  return (r <= 1 ? 1 : r <= 2 ? 2 : r <= 5 ? 5 : 10) * p;
}
function drawTrace(f) {
  const { ctx, w, h } = fitCanvas($('trace'));
  ctx.clearRect(0, 0, w, h);
  const L = 34, R = 8, T = 8, B = 20, pw = w - L - R, ph = h - T - B, n = f.N * f.N;
  const y = m => T + (1 - m) / 2 * ph;
  ctx.font = '11px "IBM Plex Sans", system-ui, sans-serif'; ctx.textBaseline = 'middle'; ctx.lineWidth = 1;
  ctx.strokeStyle = theme.line; ctx.fillStyle = theme.ink2; ctx.textAlign = 'right';
  for (const [m, lab] of [[1, '+1'], [0, '0'], [-1, '−1']]) {
    ctx.beginPath(); ctx.moveTo(L, Math.round(y(m)) + 0.5); ctx.lineTo(L + pw, Math.round(y(m)) + 0.5); ctx.stroke();
    ctx.fillText(lab, L - 6, y(m));
  }
  const tr = f.trace, len = tr.len, total = len * tr.bsize;
  if (len >= 2) {
    const x = k => L + (k + 0.5) / len * pw;
    ctx.beginPath();
    ctx.moveTo(x(0), y(tr.max[0] / n));
    for (let k = 1; k < len; k++) ctx.lineTo(x(k), y(tr.max[k] / n));
    for (let k = len - 1; k >= 0; k--) ctx.lineTo(x(k), y(tr.min[k] / n));
    ctx.closePath();
    ctx.fillStyle = theme.accent; ctx.strokeStyle = theme.accent; ctx.lineJoin = 'round';
    ctx.globalAlpha = 0.85; ctx.fill(); ctx.globalAlpha = 1; ctx.stroke();
  }
  const msp = C.mSpont(f.P.T, f.P.J);
  if (msp > 0) {
    ctx.strokeStyle = theme.ink2;
    for (const sgn of [1, -1]) {
      ctx.setLineDash([]); ctx.globalAlpha = 0.55;
      ctx.beginPath(); ctx.moveTo(L, y(sgn * msp)); ctx.lineTo(L + pw, y(sgn * msp)); ctx.stroke();
      ctx.setLineDash([5, 4]); ctx.globalAlpha = 0.9;
      ctx.beginPath(); ctx.moveTo(L, y(sgn * f.P.theta * msp)); ctx.lineTo(L + pw, y(sgn * f.P.theta * msp)); ctx.stroke();
    }
    ctx.setLineDash([]); ctx.globalAlpha = 1;
  }
  ctx.fillStyle = theme.ink2; ctx.textBaseline = 'top';
  if (total > 0) {
    const step = niceStep(total, Math.max(3, Math.floor(pw / 110)));
    for (let t = 0; t <= total * 1.0001; t += step) {
      const px = L + t / total * pw;
      ctx.textAlign = t === 0 ? 'left' : (px > L + pw - 24 ? 'right' : 'center');
      ctx.fillText(compact(t), px, T + ph + 5);
    }
  }
  $('trace_cap').textContent = total > 0 ? 'time in MCS since the last parameter change; ' + tr.bsize + (tr.bsize === 1 ? ' sweep per bin' : ' sweeps per bin') : '';
}

// ---------------------------------------------------------------- readouts
function tauText(n, t) { return n > 0 ? sci(t / n) : (t > 0 ? '> ' + sci(t) : '–'); }
function updateReadouts(f) {
  const P = f.P, tc = C.Tc(P.J), n = f.N * f.N, r = f.rec, bs = C.betaSigma(P.T, P.J);
  const tau = $('r_tau'), sub = $('r_tau_sub');
  tau.textContent = '';
  const unit = () => { const u = document.createElement('span'); u.className = 'unit'; u.textContent = 'MCS'; tau.appendChild(u); };
  if (P.T >= tc) { tau.textContent = 'not defined'; sub.textContent = 'T is at or above Tc: there is no ordered state to flip.'; }
  else if (!r) { tau.textContent = '–'; sub.textContent = f.running ? 'Settling after a parameter change.' : 'Paused.'; }
  else {
    const nf = flips(r), to = tobs(r);
    if (nf > 0) {
      tau.appendChild(document.createTextNode(sci(to / nf))); unit();
      sub.textContent = '± ' + sci(to / nf / Math.sqrt(nf), 2) + ' (' + (100 / Math.sqrt(nf)).toFixed(nf > 400 ? 1 : 0) + '%), ' + nf.toLocaleString('en-US') + (nf === 1 ? ' flip in ' : ' flips in ') + sci(to) + ' MCS';
    } else {
      tau.appendChild(document.createTextNode(to > 0 ? '> ' + sci(to) : '–')); if (to > 0) unit();
      sub.textContent = 'No flip observed yet at these parameters.';
    }
  }
  $('r_tp').textContent = r ? tauText(r.nPM, r.tP) : '–';
  $('r_tm').textContent = r ? tauText(r.nMP, r.tM) : '–';
  $('r_bar').textContent = P.T < tc ? (2 * bs * P.N).toFixed(2) : '0';
  $('r_ttc').textContent = (P.T / tc).toFixed(3);
  $('r_m').textContent = (f.M / n >= 0 ? '+' : '−') + Math.abs(f.M / n).toFixed(3);
  $('r_msp').textContent = P.T < tc ? C.mSpont(P.T, P.J).toFixed(4) : '0';
  $('r_t').textContent = sci(f.t) + ' MCS';
  $('r_rate').textContent = f.running ? sci(f.rate, 2) + ' MCS/s' : 'paused';
  const st = $('r_state');
  st.textContent = f.state > 0 ? 'state +' : f.state < 0 ? 'state −' : 'between states';
  st.className = 'pill' + (f.state > 0 ? ' up' : f.state < 0 ? ' down' : '');
  $('lat_cap').textContent = f.N + ' × ' + f.N + ' = ' + n.toLocaleString('en-US') + ' spins';
}

// ---------------------------------------------------------------- plots (SVG)
const sameModel = r => Math.abs(r.J - params.J) < 1e-6 && Math.abs(r.h - params.h) < 1e-6 && r.dyn === params.dyn && Math.abs(r.theta - params.theta) < 1e-6;
function pointOf(r) {
  const n = flips(r), t = tobs(r);
  if (n > 0) { const tau = t / n, e = Math.exp(1 / Math.sqrt(n)); return { r, n, tau, lo: tau / e, hi: tau * e, bound: false }; }
  if (t > 0) return { r, n: 0, tau: t, lo: t, hi: t, bound: true };
  return null;
}
// weighted least squares for ln(tau) - 2 sigma N / T = a + alpha ln N
function fitGuide(pts, T, J) {
  const use = pts.filter(p => !p.bound);
  if (use.length < 3) return null;
  const bs2 = 2 * C.betaSigma(T, J);
  let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const p of use) { const w = p.n, x = Math.log(p.r.N), y = Math.log(p.tau) - bs2 * p.r.N; sw += w; sx += w * x; sy += w * y; sxx += w * x * x; sxy += w * x * y; }
  const det = sw * sxx - sx * sx;
  if (!(det > 1e-12)) return null;
  const alpha = (sw * sxy - sx * sy) / det, a = (sy - alpha * sx) / sw;
  return { a, alpha, bs2, f: N => Math.exp(a + alpha * Math.log(N) + bs2 * N) };
}
const plotState = { T: { pts: [] }, N: { pts: [] } }, hoverFns = {};
const esc = v => String(v).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function renderPlot(kind, set) {
  // kind 'T': x = T, series by N.  kind 'N': x = N, series by T.
  const svg = $('pl_' + kind), box = $('pb_' + kind), W = Math.max(300, box.clientWidth), H = Math.round(clamp(W * 0.66, 250, 350));
  const mL = 44, mR = 62, mT = 28, mB = 36, pw = W - mL - mR, ph = H - mT - mB;
  const xOf = kind === 'T' ? (r => r.T) : (r => r.N), sOf = kind === 'T' ? (r => r.N) : (r => r.T);
  const keys = Array.from(new Set(set.map(p => sOf(p.r)))).sort((a, b) => a - b);
  const series = keys.map((k, i) => ({ key: k, color: rampColor(kind === 'T' ? 'N' : 'T', keys.length > 1 ? i / (keys.length - 1) : 0.6),
    pts: set.filter(p => sOf(p.r) === k).sort((a, b) => xOf(a.r) - xOf(b.r)) }));
  const tc = C.Tc(params.J);
  // domains
  let x0, x1, y0 = 1, y1 = 6;
  if (set.length) {
    const xs = set.map(p => xOf(p.r)); x0 = Math.min(...xs); x1 = Math.max(...xs);
    y0 = Math.floor(Math.log10(Math.min(...set.map(p => p.lo))) + 1e-9); y1 = Math.ceil(Math.log10(Math.max(...set.map(p => p.hi))) - 1e-9);
    if (y1 - y0 < 2) y1 = y0 + 2;
  } else if (kind === 'T') { x0 = 0.75 * tc; x1 = tc; } else { x0 = 4; x1 = 16; }
  if (kind === 'T') { if (x1 >= 0.9 * tc) x1 = Math.max(x1, tc); const pad = Math.max(0.02, 0.05 * (x1 - x0)); x0 -= pad; x1 += pad; }
  else { const pad = Math.max(1, 0.05 * (x1 - x0)); x0 -= pad; x1 += pad; }
  const X = v => mL + (v - x0) / (x1 - x0) * pw, Y = tau => mT + (y1 - Math.log10(tau)) / (y1 - y0) * ph;
  const o = [];
  o.push('<g font-family="IBM Plex Sans, system-ui, sans-serif" font-size="11" fill="' + theme.ink2 + '">');
  // y grid and ticks (decades)
  const dstep = (y1 - y0) > 8 ? 2 : 1;
  for (let e = y0; e <= y1; e += dstep) {
    const yy = Math.round(mT + (y1 - e) / (y1 - y0) * ph) + 0.5;
    o.push('<line x1="' + mL + '" x2="' + (mL + pw) + '" y1="' + yy + '" y2="' + yy + '" stroke="' + theme.line + '"/>');
    o.push('<text x="' + (mL - 7) + '" y="' + (yy + 4) + '" text-anchor="end">10<tspan dy="-5" font-size="8.5">' + e + '</tspan></text>');
  }
  o.push('<text x="' + (mL - 34) + '" y="11" fill="' + theme.ink2 + '">τ (MCS), log scale</text>');
  // x ticks
  let ticks;
  if (kind === 'N') {
    const ns = Array.from(new Set(set.map(p => p.r.N))).sort((a, b) => a - b);
    if (ns.length && ns.length <= 9 && pw / ns.length > 26) ticks = ns;
    else { const st = Math.max(1, Math.round(niceStep(x1 - x0, 6))); ticks = []; for (let v = Math.ceil(x0 / st) * st; v <= x1; v += st) ticks.push(v); }
  } else { const st = niceStep(x1 - x0, Math.max(3, Math.floor(pw / 70))); ticks = []; for (let v = Math.ceil(x0 / st - 1e-9) * st; v <= x1 + 1e-9; v += st) ticks.push(+v.toFixed(6)); }
  const yb = mT + ph + 0.5;
  o.push('<line x1="' + mL + '" x2="' + (mL + pw) + '" y1="' + yb + '" y2="' + yb + '" stroke="' + theme.axis + '"/>');
  for (const v of ticks) {
    const xx = Math.round(X(v)) + 0.5;
    o.push('<line x1="' + xx + '" x2="' + xx + '" y1="' + yb + '" y2="' + (yb + 4) + '" stroke="' + theme.axis + '"/>');
    o.push('<text x="' + xx + '" y="' + (yb + 16) + '" text-anchor="middle">' + (kind === 'T' ? v.toFixed(niceDigits(ticks)) : v) + '</text>');
  }
  o.push('<text x="' + (mL + pw / 2) + '" y="' + (H - 3) + '" text-anchor="middle">' + (kind === 'T' ? 'T' : 'N') + '</text>');
  if (kind === 'T' && tc > x0 && tc < x1 + 1e-9) {
    const xx = Math.round(X(tc)) + 0.5;
    o.push('<line x1="' + xx + '" x2="' + xx + '" y1="' + mT + '" y2="' + yb + '" stroke="' + theme.axis + '"/>');
    o.push('<text x="' + (xx - 4) + '" y="' + (mT + 11) + '" text-anchor="end">T<tspan dy="3" font-size="8.5">c</tspan></text>');
  }
  if (!set.length) o.push('<text x="' + (mL + pw / 2) + '" y="' + (mT + ph / 2) + '" text-anchor="middle" font-size="12.5">No points yet for these parameters. Run the simulation below Tc or start a scan.</text>');
  o.push('</g>');
  // series
  const hit = [], ends = [], lgItems = [];
  for (const s of series) {
    let guide = null;
    if (kind === 'N' && showGuide && Math.abs(params.h) < 1e-9) guide = fitGuide(s.pts, s.key, params.J);
    if (guide) {
      const real = s.pts.filter(p => !p.bound), a = real[0].r.N, b = real[real.length - 1].r.N, d = [];
      for (let i = 0; i <= 40; i++) { const N = a + (b - a) * i / 40; d.push((i ? 'L' : 'M') + X(N).toFixed(1) + ' ' + clamp(Y(guide.f(N)), mT - 40, mT + ph + 40).toFixed(1)); }
      o.push('<path d="' + d.join('') + '" fill="none" stroke="' + s.color + '" stroke-width="1.25" stroke-dasharray="5 4" opacity="0.9"/>');
    }
    const real = s.pts.filter(p => !p.bound);
    if (real.length > 1) o.push('<path d="' + real.map((p, i) => (i ? 'L' : 'M') + X(xOf(p.r)).toFixed(1) + ' ' + Y(p.tau).toFixed(1)).join('') + '" fill="none" stroke="' + s.color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>');
    for (const p of s.pts) {
      const px = X(xOf(p.r)), py = Y(p.tau);
      if (p.bound) o.push('<path d="M' + (px - 4.5).toFixed(1) + ' ' + (py + 3.5).toFixed(1) + 'h9l-4.5 -8z" fill="' + theme.surface + '" stroke="' + s.color + '" stroke-width="1.5" stroke-linejoin="round"/>');
      else {
        if (Y(p.lo) - Y(p.hi) > 9) o.push('<line x1="' + px.toFixed(1) + '" x2="' + px.toFixed(1) + '" y1="' + Y(p.hi).toFixed(1) + '" y2="' + Y(p.lo).toFixed(1) + '" stroke="' + s.color + '" stroke-width="1"/>');
        o.push('<circle cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="4" fill="' + s.color + '" stroke="' + theme.surface + '" stroke-width="1.5"/>');
      }
      if (p.r.N === params.N && Math.abs(p.r.T - params.T) < 1e-6) o.push('<circle cx="' + px.toFixed(1) + '" cy="' + py.toFixed(1) + '" r="7.5" fill="none" stroke="' + theme.ink + '" stroke-width="1.25"/>');
      hit.push({ px, py, p, color: s.color });
    }
    const last = (real.length ? real : s.pts)[(real.length ? real : s.pts).length - 1];
    if (last) ends.push({ x: X(xOf(last.r)) + 9, y: Y(last.tau) + 4, text: kind === 'T' ? 'N = ' + s.key : 'T = ' + fmtT(s.key) });
    lgItems.push({ color: s.color, text: (kind === 'T' ? String(s.key) : fmtT(s.key)) + (guide ? ' (α = ' + guide.alpha.toFixed(2) + ')' : '') });
  }
  // direct end labels where they do not collide
  ends.sort((a, b) => a.y - b.y);
  let lastY = -1e9;
  o.push('<g font-family="IBM Plex Mono, ui-monospace, monospace" font-size="10.5" fill="' + theme.ink2 + '" stroke="' + theme.surface + '" stroke-width="3" stroke-linejoin="round" paint-order="stroke">');
  for (const e of ends) if (e.y - lastY >= 12 && e.x < W - 40) { o.push('<text x="' + e.x.toFixed(1) + '" y="' + e.y.toFixed(1) + '">' + esc(e.text) + '</text>'); lastY = e.y; }
  o.push('</g><circle class="hl" r="6.5" fill="none" stroke="' + theme.ink + '" stroke-width="2" visibility="hidden"/>');
  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H); svg.setAttribute('height', H);
  svg.innerHTML = o.join('');
  plotState[kind].pts = hit;
  // legend
  const lg = $('lg_' + kind); lg.textContent = '';
  if (lgItems.length) {
    const head = document.createElement('span'); head.textContent = kind === 'T' ? 'N' : 'T'; lg.appendChild(head);
    for (const it of lgItems) {
      const k = document.createElement('span'); k.className = 'key';
      k.innerHTML = '<svg width="18" height="10" aria-hidden="true"><line x1="0" x2="18" y1="5" y2="5" stroke="' + it.color + '" stroke-width="2"/><circle cx="9" cy="5" r="3.5" fill="' + it.color + '"/></svg>';
      k.appendChild(document.createTextNode(it.text)); lg.appendChild(k);
    }
  }
  if (hoverFns[kind]) hoverFns[kind]();
}
function niceDigits(ticks) { let d = 0; for (const v of ticks) { const s = String(+v.toFixed(4)), i = s.indexOf('.'); if (i >= 0) d = Math.max(d, s.length - i - 1); } return Math.min(d, 3); }
function fmtT(T) { const s = T.toFixed(4).replace(/0+$/, ''); const i = s.indexOf('.'); return (s.length - i - 1) < 2 ? T.toFixed(2) : s; }

function renderPlots() {
  const set = records.filter(sameModel).map(pointOf).filter(Boolean);
  renderPlot('T', set); renderPlot('N', set);
  const all = records.filter(r => flips(r) > 0 || r.capped).length;
  $('set_cap').textContent = 'Plots show the ' + set.length + (set.length === 1 ? ' point' : ' points') + ' measured with J = ' + params.J.toFixed(2) + ', h = ' + params.h.toFixed(3)
    + ', ' + (params.dyn === 'glauber' ? 'Glauber' : 'Metropolis') + ' dynamics, θ = ' + params.theta.toFixed(2)
    + (all > set.length ? '. ' + (all - set.length) + ' more stored for other settings.' : '.') + ' The ring marks the current N and T.';
}
function initHover(kind) {
  const box = $('pb_' + kind), tip = box.querySelector('.tip'), svg = $('pl_' + kind);
  const hide = () => { tip.style.display = 'none'; const hl = svg.querySelector('.hl'); if (hl) hl.setAttribute('visibility', 'hidden'); };
  let last = null;
  box.addEventListener('pointerleave', () => { last = null; hide(); });
  box.addEventListener('pointermove', ev => { const rc = svg.getBoundingClientRect(); last = [ev.clientX - rc.left, ev.clientY - rc.top]; show(); });
  hoverFns[kind] = () => { if (last) show(); };
  function show() {
    const mx = last[0], my = last[1];
    let best = null, bd = 28 * 28;
    for (const h of plotState[kind].pts) { const d = (h.px - mx) * (h.px - mx) + (h.py - my) * (h.py - my); if (d < bd) { bd = d; best = h; } }
    if (!best) { hide(); return; }
    const hl = svg.querySelector('.hl');
    if (hl) { hl.setAttribute('cx', best.px); hl.setAttribute('cy', best.py); hl.setAttribute('visibility', 'visible'); }
    const p = best.p, r = p.r; tip.textContent = '';
    const b = document.createElement('b');
    b.textContent = p.bound ? 'τ > ' + sci(p.tau) + ' MCS' : 'τ = ' + sci(p.tau) + ' ± ' + sci(p.tau / Math.sqrt(p.n), 2) + ' MCS';
    tip.appendChild(b);
    const lines = ['N = ' + r.N + ',  T = ' + fmtT(r.T) + '  (T/Tc = ' + (r.T / C.Tc(r.J)).toFixed(3) + ')',
      p.bound ? 'no flip in ' + sci(tobs(r)) + ' MCS' : p.n.toLocaleString('en-US') + (p.n === 1 ? ' flip in ' : ' flips in ') + sci(tobs(r)) + ' MCS',
      '2σN/T = ' + (2 * C.betaSigma(r.T, r.J) * r.N).toFixed(2)];
    for (const t of lines) { const d = document.createElement('div'); d.className = 't2'; d.textContent = t; tip.appendChild(d); }
    tip.style.display = 'block';
    const tw = tip.offsetWidth, th = tip.offsetHeight, bw = box.clientWidth;
    tip.style.left = clamp(best.px + 12 + tw > bw ? best.px - tw - 12 : best.px + 12, 0, Math.max(0, bw - tw)) + 'px';
    tip.style.top = Math.max(0, best.py - th - 8) + 'px';
  }
}

// ---------------------------------------------------------------- table and export
const COLS = [['N', r => r.N], ['T', r => fmtT(r.T)], ['T/Tc', r => (r.T / C.Tc(r.J)).toFixed(4)],
  ['τ (MCS)', r => flips(r) ? sci(tobs(r) / flips(r)) : '> ' + sci(tobs(r))], ['rel. error', r => flips(r) ? (100 / Math.sqrt(flips(r))).toFixed(1) + '%' : '–'],
  ['flips', r => flips(r)], ['observed (MCS)', r => sci(tobs(r))], ['τ in +', r => tauText(r.nPM, r.tP)], ['τ in −', r => tauText(r.nMP, r.tM)],
  ['2σN/T', r => (2 * C.betaSigma(r.T, r.J) * r.N).toFixed(2)]];
function renderTable() {
  const rows = records.filter(sameModel).filter(r => tobs(r) > 0).sort((a, b) => a.N - b.N || a.T - b.T);
  $('data_sum').textContent = 'Data table (' + rows.length + (rows.length === 1 ? ' row' : ' rows') + ' for the current settings)';
  if (!$('data_details').open) return;
  const tbl = $('tbl'); tbl.textContent = '';
  const hr = tbl.insertRow(); for (const [h] of COLS) { const th = document.createElement('th'); th.textContent = h; hr.appendChild(th); }
  for (const r of rows) { const tr = tbl.insertRow(); for (const [, f] of COLS) tr.insertCell().textContent = f(r); }
}
function csvText() {
  const head = ['J', 'h', 'dynamics', 'theta', 'N', 'T', 'T_over_Tc', 'tau_mcs', 'tau_rel_err', 'n_flips', 't_obs_mcs', 'n_plus_to_minus', 't_plus_mcs', 'n_minus_to_plus', 't_minus_mcs', 'two_sigma_N_over_T', 'lower_bound_only'];
  const lines = [head.join(',')];
  for (const r of records.slice().sort((a, b) => a.J - b.J || a.h - b.h || a.dyn.localeCompare(b.dyn) || a.theta - b.theta || a.N - b.N || a.T - b.T)) {
    const n = flips(r), t = tobs(r); if (!(t > 0)) continue;
    lines.push([r.J, r.h, r.dyn, r.theta, r.N, r.T, (r.T / C.Tc(r.J)).toFixed(6), n ? (t / n).toPrecision(8) : '', n ? (1 / Math.sqrt(n)).toPrecision(4) : '', n, t, r.nPM, r.tP, r.nMP, r.tM,
      (2 * C.betaSigma(r.T, r.J) * r.N).toFixed(5), n ? 0 : 1].join(','));
  }
  return lines.join('\n') + '\n';
}
function initData() {
  const status = t => { $('data_status').textContent = t; };
  $('data_details').addEventListener('toggle', renderTable);
  $('b_copy').addEventListener('click', () => {
    const text = csvText(), boxed = () => { const b = $('csv_box'); b.hidden = false; b.value = text; b.focus(); b.select(); status('Copy blocked by the browser. The CSV is in the box below: press Ctrl/Cmd+C.'); };
    try { navigator.clipboard.writeText(text).then(() => status('Copied ' + (text.split('\n').length - 2) + ' rows (all settings).'), boxed); } catch (e) { boxed(); }
  });
  let armed = null;
  $('b_clear').addEventListener('click', () => {
    const b = $('b_clear');
    if (!armed) { b.textContent = 'Click again to erase every point'; armed = setTimeout(() => { armed = null; b.textContent = 'Clear all data'; }, 3500); return; }
    clearTimeout(armed); armed = null; b.textContent = 'Clear all data';
    host.post({ type: 'clear' }); status('All points erased.');
  });
  // file download: plain browser download on a normal web page, the host capability inside Claude
  const tryDl = () => {
    if (!(window.claude && typeof window.claude.use === 'function')) {
      const b = $('b_dl'); b.hidden = false;
      b.addEventListener('click', () => {
        const url = URL.createObjectURL(new Blob([csvText()], { type: 'text/csv' }));
        const a = document.createElement('a'); a.href = url; a.download = 'ising_flip_times.csv';
        document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
        status('Download started.');
      });
      return;
    }
    window.claude.use('downloads').then(d => {
      if (!d) return;
      const b = $('b_dl'); b.hidden = false;
      b.addEventListener('click', () => { d.save({ filename: 'ising_flip_times.csv', data: csvText() }).then(() => status('File saved.'), err => status(err && err.code === 'declined' ? 'Download cancelled.' : 'Download unavailable here; use Copy CSV.')); });
    }).catch(() => {});
  };
  tryDl();
}

// ---------------------------------------------------------------- main loop
function loop() {
  if (frameNew && frame) {
    frameNew = false;
    syncScan(frame); drawLattice(frame); drawTrace(frame); updateReadouts(frame);
  }
  if (dataNew || plotsDirty) { const d = dataNew; dataNew = false; plotsDirty = false; renderPlots(); renderTable(); if (d) saveSoon(); }
  requestAnimationFrame(loop);
}
function refreshTheme() { readTheme(); plotsDirty = true; frameNew = !!frame; }

readTheme();
initControls(); initScan(); initData(); initHover('T'); initHover('N');
startHost();
if (window.matchMedia) { const mq = matchMedia('(prefers-color-scheme: dark)'); if (mq.addEventListener) mq.addEventListener('change', refreshTheme); }
new MutationObserver(refreshTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
if (window.ResizeObserver) new ResizeObserver(() => { plotsDirty = true; frameNew = !!frame; }).observe($('pb_T'));
addEventListener('resize', () => { plotsDirty = true; frameNew = !!frame; });
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { plotsDirty = true; });
requestAnimationFrame(loop);
})();
