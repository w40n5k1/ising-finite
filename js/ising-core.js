// =====================================================================================
// ising-core.js -- engine for the ising-finite simulator.
// Exact reference formulas, the single-spin-flip Monte Carlo engine, and the simulation
// actor that the page drives by messages. Loaded three ways, unchanged:
//   <script src="js/ising-core.js">      (main page; defines the global IsingCore)
//   importScripts('ising-core.js')        (js/worker.js)
//   require('../js/ising-core.js')        (Node: tests and paper scripts)
// Conventions: k_B = 1; H = -J sum_<ij> s_i s_j - h sum_i s_i on an N x N torus;
// time unit = 1 Monte Carlo sweep (MCS) = N^2 single-spin-flip attempts at random sites.
// =====================================================================================
const IsingCore = (function () {
  'use strict';

  // ---------- Exact results, infinite square lattice, h = 0 ----------
  // Critical temperature (Kramers-Wannier 1941, Onsager 1944): sinh(2J/Tc) = 1.
  const TC_OVER_J = 2 / Math.log(1 + Math.SQRT2);
  function Tc(J) { return TC_OVER_J * J; }

  // Spontaneous magnetization (Onsager 1949, Yang 1952).
  function mSpont(T, J) {
    if (T >= Tc(J)) return 0;
    const s = Math.sinh(2 * J / T);
    return Math.pow(1 - 1 / (s * s * s * s), 0.125);
  }

  // Surface tension of an axis-parallel interface divided by T (Onsager 1944):
  // sigma/T = 2K + ln tanh K, K = J/T. Vanishes at Tc.
  function betaSigma(T, J) {
    if (T >= Tc(J)) return 0;
    const K = J / T;
    return 2 * K + Math.log(Math.tanh(K));
  }

  // ---------- Engine ----------
  const TRACE_CAP = 2048;           // bins kept for the m(t) trace (min/max envelope per bin)
  const TWO32 = 4294967296;

  function Lattice(N, seed) {
    const n = N * N;
    this.N = N; this.n = n;
    this.s = new Int8Array(n).fill(1);
    this.M = n;                      // total magnetization, updated incrementally
    const nb = this.nb = new Int32Array(4 * n);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x;
      nb[4 * i]     = y * N + (x + 1) % N;
      nb[4 * i + 1] = y * N + (x + N - 1) % N;
      nb[4 * i + 2] = ((y + 1) % N) * N + x;
      nb[4 * i + 3] = ((y + N - 1) % N) * N + x;
    }
    // xoshiro128** state, seeded with splitmix32
    let z = seed >>> 0;
    const sm = () => {
      z = (z + 0x9e3779b9) >>> 0;
      let r = z;
      r = Math.imul(r ^ (r >>> 16), 0x85ebca6b);
      r = Math.imul(r ^ (r >>> 13), 0xc2b2ae35);
      return (r ^ (r >>> 16)) | 0;
    };
    this.r0 = sm(); this.r1 = sm(); this.r2 = sm(); this.r3 = sm();
    if ((this.r0 | this.r1 | this.r2 | this.r3) === 0) this.r0 = 1;

    this.acc = new Float64Array(10); // acceptance probability * 2^32, index 5*(s>0) + (nn+4)/2
    this.t = 0;                      // elapsed sweeps
    // flip detector (hysteresis): state +1 above +hi, -1 below lo, 0 until a well is entered
    this.hi = 0; this.lo = 0; this.state = 0; this.tLast = 0;
    this.statsOn = false;
    this.stat = { tP: 0, tM: 0, nPM: 0, nMP: 0 };
    this.resetTrace();
  }

  Lattice.prototype.setParams = function (J, h, T, dyn) {
    const acc = this.acc;
    for (let up = 0; up < 2; up++) for (let k = 0; k < 5; k++) {
      const si = up ? 1 : -1, nn = 2 * k - 4;
      const dE = 2 * si * (J * nn + h);          // energy change if spin i flips
      let p;
      if (dyn === 'glauber') p = 1 / (1 + Math.exp(dE / T));
      else p = dE <= 0 ? 1 : Math.exp(-dE / T);  // Metropolis
      acc[5 * up + k] = p * TWO32;
    }
  };

  Lattice.prototype.setThreshold = function (mStar) {
    this.hi = mStar * this.n; this.lo = -this.hi;
  };

  Lattice.prototype.resetTrace = function () {
    this.trMin = new Float32Array(TRACE_CAP);
    this.trMax = new Float32Array(TRACE_CAP);
    this.trLen = 0; this.bsize = 1; this.bcnt = 0;
    this.bmin = this.n + 1; this.bmax = -this.n - 1;
    this.trT0 = this.t;
  };

  // store one finished bin; halve the resolution when the buffer is full
  Lattice.prototype.pushBin = function (bmin, bmax) {
    const mn = this.trMin, mx = this.trMax;
    mn[this.trLen] = bmin; mx[this.trLen] = bmax; this.trLen++;
    if (this.trLen === TRACE_CAP) {
      const half = TRACE_CAP >> 1;
      for (let k = 0; k < half; k++) {
        mn[k] = Math.min(mn[2 * k], mn[2 * k + 1]);
        mx[k] = Math.max(mx[2 * k], mx[2 * k + 1]);
      }
      this.trLen = half; this.bsize *= 2;
    }
    return this.bsize;
  };

  // Advance by `sweeps` MCS. Flip detection and trace are evaluated once per sweep.
  Lattice.prototype.run = function (sweeps) {
    const s = this.s, nb = this.nb, acc = this.acc, n = this.n, st = this.stat;
    const scale = n / TWO32, hi = this.hi, lo = this.lo, on = this.statsOn;
    let a = this.r0, b = this.r1, c = this.r2, d = this.r3;
    let M = this.M, state = this.state, t = this.t, tLast = this.tLast;
    let bmin = this.bmin, bmax = this.bmax, bcnt = this.bcnt, bsize = this.bsize;
    for (let sw = 0; sw < sweeps; sw++) {
      for (let j = 0; j < n; j++) {
        // xoshiro128**
        let r = Math.imul(b, 5); r = Math.imul((r << 7) | (r >>> 25), 9) >>> 0;
        let q = b << 9; c ^= a; d ^= b; b ^= c; a ^= d; c ^= q; d = (d << 11) | (d >>> 21);
        const i = (r * scale) | 0, i4 = i << 2, si = s[i];
        const nn = s[nb[i4]] + s[nb[i4 + 1]] + s[nb[i4 + 2]] + s[nb[i4 + 3]];
        const p = acc[(si > 0 ? 5 : 0) + ((nn + 4) >> 1)];
        if (p < TWO32) {
          r = Math.imul(b, 5); r = Math.imul((r << 7) | (r >>> 25), 9) >>> 0;
          q = b << 9; c ^= a; d ^= b; b ^= c; a ^= d; c ^= q; d = (d << 11) | (d >>> 21);
          if (r >= p) continue;
        }
        s[i] = -si; M -= 2 * si;
      }
      t++;
      if (M > hi) {
        if (state !== 1) {
          if (state === -1 && on) { st.tM += t - tLast; st.nMP++; }
          tLast = t; state = 1;
        }
      } else if (M < lo) {
        if (state !== -1) {
          if (state === 1 && on) { st.tP += t - tLast; st.nPM++; }
          tLast = t; state = -1;
        }
      }
      if (M < bmin) bmin = M;
      if (M > bmax) bmax = M;
      if (++bcnt === bsize) {
        bsize = this.pushBin(bmin, bmax);
        bcnt = 0; bmin = n + 1; bmax = -n - 1;
      }
    }
    // credit the open residence interval, so that observation time is always current
    if (state !== 0) {
      if (on) { if (state > 0) st.tP += t - tLast; else st.tM += t - tLast; }
      tLast = t;
    }
    this.r0 = a; this.r1 = b; this.r2 = c; this.r3 = d;
    this.M = M; this.state = state; this.t = t; this.tLast = tLast;
    this.bmin = bmin; this.bmax = bmax; this.bcnt = bcnt;
  };

  Lattice.prototype.energy = function (J, h) {
    const s = this.s, nb = this.nb, n = this.n;
    let bonds = 0;
    for (let i = 0; i < n; i++) bonds += s[i] * (s[nb[4 * i]] + s[nb[4 * i + 2]]);
    return -J * bonds - h * this.M;
  };

  // ---------- Records ----------
  // One record per parameter set. Pooled over every run segment spent at those parameters:
  // tP, tM = sweeps observed in the + and - wells; nPM, nMP = number of +->- and -->+ flips.
  function keyOf(P) {
    return [P.J.toFixed(3), P.h.toFixed(4), P.dyn, P.theta.toFixed(2), P.N, P.T.toFixed(4)].join('|');
  }
  function newRecord(P) {
    return { J: P.J, h: P.h, dyn: P.dyn, theta: P.theta, N: P.N, T: P.T,
             tP: 0, tM: 0, nPM: 0, nMP: 0, capped: false };
  }
  const flipsOf = r => r.nPM + r.nMP;
  const tobsOf = r => r.tP + r.tM;

  // ---------- Actor: owns the lattice, the dataset and the scan; talks by messages ----------
  function createActor(post, env) {
    const now = env.now, budgetMs = env.budgetMs || 25;
    let P = { J: 1, h: 0, T: 2, N: 16, dyn: 'metropolis', theta: 0.7 };
    let lat = null, rec = null, running = false, speed = Infinity;
    const data = new Map();
    const idle = { tP: 0, tM: 0, nPM: 0, nMP: 0 };
    let statsResumeAt = 0, scan = null, seedCounter = (env.seed >>> 0) || 1;
    let dataDirty = false, lastFrame = 0, lastData = 0, frameDue = true;
    let rate = 0, rateT = 0, rateSweeps = 0;

    function freshLattice() {
      lat = new Lattice(P.N, (seedCounter = (seedCounter * 1664525 + 1013904223) >>> 0));
      lat.setParams(P.J, P.h, P.T, P.dyn);
      lat.setThreshold(P.theta * mSpont(P.T, P.J));
    }
    function closeStats() {
      if (rec && flipsOf(rec) === 0 && !rec.capped) data.delete(keyOf(rec));
      rec = null; lat.statsOn = false; lat.stat = idle;
    }
    function openStats() {
      if (P.T >= Tc(P.J)) return;                // no ordered phase: flip time undefined
      const k = keyOf(P);
      rec = data.get(k);
      if (!rec) { rec = newRecord(P); data.set(k, rec); }
      lat.stat = rec; lat.statsOn = true; lat.tLast = lat.t;
    }
    // Change parameters. A new N, or opts.fresh, restarts from the all-up lattice.
    function applyParams(np, opts) {
      const fresh = (opts && opts.fresh) || !lat || (np.N !== undefined && np.N !== P.N);
      if (lat) closeStats();
      P = Object.assign({}, P, np);
      if (fresh) freshLattice();
      else {
        lat.setParams(P.J, P.h, P.T, P.dyn);
        lat.setThreshold(P.theta * mSpont(P.T, P.J));
        lat.resetTrace();
      }
      closeStats();
      if (opts && opts.immediate) { statsResumeAt = 0; openStats(); }
      else statsResumeAt = now() + 300;          // settle time: sliders being dragged
      dataDirty = true; frameDue = true;
    }

    // ----- scan over (N, T) -----
    function scanStart(cfg) {
      const pts = [];
      for (const N of cfg.Ns) for (const T of cfg.Ts) {
        if (T < Tc(P.J)) pts.push({ N, T, cost: Math.log(N * N) + 2 * N * betaSigma(T, P.J) });
      }
      pts.sort((u, v) => u.cost - v.cost);       // cheapest first
      scan = { pts, i: -1, target: cfg.target, maxMs: cfg.maxSeconds * 1000, tStart: 0 };
      running = true;
      scanNext();
    }
    function scanNext() {
      for (scan.i++; scan.i < scan.pts.length; scan.i++) {
        const pt = scan.pts[scan.i];
        applyParams({ N: pt.N, T: pt.T }, { fresh: true, immediate: true });
        if (flipsOf(rec) < scan.target) { scan.tStart = now(); return; }
      }
      scan = null; running = false; frameDue = true; dataDirty = true;
    }
    function scanPointDone() {
      if (flipsOf(rec) >= scan.target) return true;
      if (now() - scan.tStart >= scan.maxMs) {
        if (flipsOf(rec) === 0) rec.capped = true;   // keep as a lower bound: tau > t_obs
        return true;
      }
      return false;
    }

    // ----- main loop -----
    let scheduled = false, mc = null;
    function schedule(delay) {
      if (scheduled) return;
      scheduled = true;
      if (delay > 0 || typeof MessageChannel === 'undefined') setTimeout(wake, delay);
      else {
        if (!mc) { mc = new MessageChannel(); mc.port1.onmessage = wake; }
        mc.port2.postMessage(0);
      }
    }
    function wake() { scheduled = false; tick(); }

    function tick() {
      const t0 = now();
      if (running && lat) {
        if (!lat.statsOn && !scan && t0 >= statsResumeAt) openStats();
        const chunk = Math.max(1, Math.round(20000 / lat.n));
        const fast = scan || speed === Infinity;
        let left = fast ? Infinity : speed, done = 0;
        do {
          const k = Math.min(chunk, left);
          lat.run(k); done += k; left -= k;
          if (scan && scanPointDone()) { dataDirty = true; scanNext(); break; }
        } while (left > 0 && now() - t0 < budgetMs);
        rateSweeps += done;
        const t1 = now();
        if (t1 - rateT > 500) { rate = rateSweeps * 1000 / (t1 - rateT); rateT = t1; rateSweeps = 0; }
        if (lat.statsOn) dataDirty = true;
      }
      const t2 = now();
      if (frameDue || (running && t2 - lastFrame >= 33)) { lastFrame = t2; frameDue = false; postFrame(); }
      if (dataDirty && t2 - lastData >= 500) { lastData = t2; dataDirty = false; postData(); }
      if (running) schedule((scan || speed === Infinity) ? 0 : 16);
      else if (dataDirty) schedule(500);
    }

    function postFrame() {
      if (!lat) return;
      const len = lat.trLen;
      post({
        type: 'frame', P, N: lat.N, spins: lat.s.slice(), t: lat.t, M: lat.M, state: lat.state,
        running, rate: running ? rate : 0, statsOn: lat.statsOn,
        rec: rec ? Object.assign({}, rec) : null,
        trace: { min: lat.trMin.slice(0, len), max: lat.trMax.slice(0, len), len, bsize: lat.bsize,
                 t0: lat.trT0 },
        scan: scan ? { i: scan.i, total: scan.pts.length, target: scan.target,
                       elapsed: now() - scan.tStart, maxMs: scan.maxMs } : null
      });
    }
    function postData() {
      post({ type: 'data', records: Array.from(data.values()).map(r => Object.assign({}, r)) });
    }

    function receive(msg) {
      switch (msg.type) {
        case 'init':
          if (msg.records) for (const r of msg.records) data.set(keyOf(r), r);
          if (msg.speed !== undefined) speed = msg.speed;
          applyParams(msg.params || {}, { fresh: true });
          running = !!msg.running; rateT = now(); rateSweeps = 0;
          break;
        case 'params': if (!scan) applyParams(msg.params); break;
        case 'run': if (!scan) { running = !!msg.on; rateT = now(); rateSweeps = 0; frameDue = true; } break;
        case 'reset': if (!scan) applyParams({}, { fresh: true }); break;
        case 'speed': speed = msg.value; break;
        case 'scanStart': if (!scan) scanStart(msg); break;
        case 'scanStop':
          if (scan) { scan = null; running = false; frameDue = true; dataDirty = true; }
          break;
        case 'clear': {
          data.clear();
          if (rec) { const fresh = newRecord(P); data.set(keyOf(P), fresh); rec = fresh; lat.stat = rec; }
          dataDirty = true; lastData = 0; frameDue = true;
          break;
        }
      }
      schedule(0);
    }
    return { receive };
  }

  return { Tc, mSpont, betaSigma, Lattice, createActor, keyOf, flipsOf, tobsOf, TC_OVER_J };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = IsingCore;
