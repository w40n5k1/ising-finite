// By Bruno Mota - METAbio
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

  // Exponential correlation length along a lattice axis for T > Tc (exact; xi^-1 = 2(K* - K),
  // tanh K* = exp(-2K)). Infinite for T <= Tc in this helper.
  function xiAbove(T, J) {
    if (T <= Tc(J)) return Infinity;
    const K = J / T;
    return 1 / (-Math.log(Math.tanh(K)) - 2 * K);
  }
  // Correlation length used only to size the equilibration period: exact axial xi above Tc;
  // below Tc the estimate 1/(2 sigma/T) (heuristic); infinite at Tc.
  function xiHeuristic(T, J) {
    if (T > Tc(J)) return xiAbove(T, J);
    const bs = betaSigma(T, J);
    return bs > 0 ? 1 / (2 * bs) : Infinity;
  }
  // Sweeps discarded before fluctuation and relaxation statistics are collected (heuristic): a few
  // relaxation times of model-A dynamics, tau ~ l^z with z ~ 2.17 and l = min(N, xi).
  function equilSweeps(N, T, J) {
    const l = Math.min(N, xiHeuristic(T, J));
    return Math.min(50000, Math.round(200 + 3 * Math.pow(l, 2.17)));
  }

  // ---------- Multi-tau correlator for the autocorrelation of m ----------
  // Ramirez, Sukumaran, Vorselaars & Likhtman, J. Chem. Phys. 133, 154103 (2010): level k holds AC_P
  // block averages over 2^k samples; level 0 gives lags 0..15, level k >= 1 lags (8..15)*2^k.
  // The accumulators (sums of products and counts) live in the record and pool over run segments;
  // the shift registers live in the lattice and restart with every segment, so no product ever
  // spans a parameter change.
  const AC_P = 16, AC_LEVELS = 24;
  function newAc() {
    const n = AC_P * AC_LEVELS;
    return { n: 0, s1: 0, s2: 0, eq: 0, C: new Array(n).fill(0), K: new Array(n).fill(0) };
  }
  function newAcBuf() {
    return { D: new Float64Array(AC_P * AC_LEVELS), fill: new Int32Array(AC_LEVELS),
             A: new Float64Array(AC_LEVELS), M: new Int32Array(AC_LEVELS) };
  }
  function acAdd(ac, b, w) {
    ac.n++; ac.s1 += w; ac.s2 += w * w;
    const D = b.D, C = ac.C, K = ac.K;
    for (let k = 0; k < AC_LEVELS; k++) {
      const base = k * AC_P;
      for (let j = AC_P - 1; j > 0; j--) D[base + j] = D[base + j - 1];
      D[base] = w;
      if (b.fill[k] < AC_P) b.fill[k]++;
      const f = b.fill[k];
      for (let j = k === 0 ? 0 : AC_P / 2; j < f; j++) { C[base + j] += w * D[base + j]; K[base + j]++; }
      b.A[k] += w;
      if (++b.M[k] < 2) return;
      w = b.A[k] / 2; b.A[k] = 0; b.M[k] = 0;
    }
  }
  // Normalized autocorrelation function of m as [lag, value] pairs (connected when h != 0).
  function acFunction(r) {
    const a = r.ac;
    if (!a || a.n < 2) return null;
    const m1 = a.s1 / a.n, m2 = a.s2 / a.n, sub = Math.abs(r.h) > 0 ? m1 * m1 : 0, v0 = m2 - sub;
    if (!(v0 > 0)) return null;
    const out = [];
    for (let k = 0; k < AC_LEVELS; k++) for (let j = k === 0 ? 0 : AC_P / 2; j < AC_P; j++) {
      const i = k * AC_P + j;
      if (a.K[i] > 0) out.push([j * Math.pow(2, k), (a.C[i] / a.K[i] - sub) / v0]);
    }
    return out;
  }
  // Integrated autocorrelation time of m with Sokal's self-consistent window: the smallest lag W on
  // the correlator grid with W >= c * tau_int(W), c = 6. tau_int(W) = 1/2 + sum_{t=1}^{W} C(t); the
  // sum is exact up to lag 15 and a trapezoid integral beyond. Relative error (Madras & Sokal 1988):
  // sqrt(2 (2W + 1) / n). Without a window (run too short) the running value is a lower bound.
  function relaxOf(r, c) {
    c = c || 6;
    const f = acFunction(r);
    if (!f || f.length < 2) return null;
    let tau = 0.5, pl = 0, pv = 1;
    for (let i = 1; i < f.length; i++) {
      const [lag, v] = f[i];
      tau += lag <= AC_P - 1 ? v : 0.5 * (pv + v) * (lag - pl);
      pl = lag; pv = v;
      if (lag >= c * tau) return { tau, W: lag, rel: Math.sqrt(2 * (2 * lag + 1) / r.ac.n), n: r.ac.n, bound: false };
    }
    return { tau, W: null, rel: NaN, n: r.ac.n, bound: true };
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
    // fluctuation statistics (T >= Tc): moments of m sampled once per sweep after t > tEq
    this.chiOn = false; this.cstat = null; this.tEq = 0;
    // relaxation statistics (all T): autocorrelation of m sampled once per sweep after t > tEq
    this.acOn = false; this.ac = null; this.acBuf = null;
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

  // Batch means for the error of <m^2>: at most 64 batches; when full, merge pairs and double the batch.
  function pushChiBatch(cs) {
    cs.bat.push(cs.bacc / cs.bsz); cs.bacc = 0; cs.bcur = 0;
    if (cs.bat.length === 64) {
      const b = cs.bat, h = [];
      for (let k = 0; k < 64; k += 2) h.push(0.5 * (b[k] + b[k + 1]));
      cs.bat = h; cs.bsz *= 2;
    }
  }

  // Advance by `sweeps` MCS. Flip detection and trace are evaluated once per sweep.
  Lattice.prototype.run = function (sweeps) {
    const s = this.s, nb = this.nb, acc = this.acc, n = this.n, st = this.stat;
    const scale = n / TWO32, hi = this.hi, lo = this.lo, on = this.statsOn;
    const chiOn = this.chiOn, cs = this.cstat, tEq = this.tEq, invn = 1 / n;
    const acOn = this.acOn, ac = this.ac, acBuf = this.acBuf;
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
      if (acOn && t > tEq) acAdd(ac, acBuf, M * invn);
      if (chiOn && t > tEq) {
        const mm = M * invn, m2 = mm * mm;
        cs.n++; cs.s1 += mm; cs.s2 += m2; cs.s4 += m2 * m2; cs.bacc += m2;
        if (++cs.bcur === cs.bsz) pushChiBatch(cs);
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
  // Records below Tc hold flip statistics; at or above Tc they hold fluctuation statistics
  // (theta is irrelevant there and stored as 0).
  const thetaOf = P => (P.T < Tc(P.J) ? P.theta : 0);
  function keyOf(P) {
    return [P.J.toFixed(3), P.h.toFixed(4), P.dyn, thetaOf(P).toFixed(2), P.N, P.T.toFixed(4)].join('|');
  }
  function newChi() { return { n: 0, s1: 0, s2: 0, s4: 0, bsz: 1, bcur: 0, bacc: 0, bat: [], eq: 0 }; }
  function newRecord(P) {
    return { J: P.J, h: P.h, dyn: P.dyn, theta: thetaOf(P), N: P.N, T: P.T,
             tP: 0, tM: 0, nPM: 0, nMP: 0, capped: false, chi: newChi(), ac: newAc() };
  }
  const flipsOf = r => r.nPM + r.nMP;
  const tobsOf = r => r.tP + r.tM;
  // Susceptibility chi = N (<m^2> - <m>^2) / T; at h = 0, <m> = 0 exactly and only <m^2> is used.
  // Relative error from the batch means of m^2 (needs >= 8 batches).
  function chiOf(r) {
    const c = r.chi;
    if (!c || c.n === 0) return null;
    const m1 = c.s1 / c.n, m2 = c.s2 / c.n, m4 = c.s4 / c.n;
    const conn = Math.abs(r.h) > 0 ? m2 - m1 * m1 : m2;
    let rel = NaN;
    const b = c.bat, nb = b.length;
    if (nb >= 8) {
      let mu = 0; for (const v of b) mu += v; mu /= nb;
      let v2 = 0; for (const v of b) v2 += (v - mu) * (v - mu);
      rel = Math.sqrt(v2 / (nb - 1) / nb) / mu;
    }
    return { chi: r.N * r.N * conn / r.T, m2, mrms: Math.sqrt(m2), U: 1 - m4 / (3 * m2 * m2), rel, sweeps: c.n, batches: nb };
  }
  const copyRecord = r => Object.assign({}, r, { chi: Object.assign({}, r.chi, { bat: r.chi.bat.slice() }),
    ac: Object.assign({}, r.ac, { C: r.ac.C.slice(), K: r.ac.K.slice() }) });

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
      if (rec && flipsOf(rec) === 0 && rec.chi.n === 0 && rec.ac.n === 0 && !rec.capped) data.delete(keyOf(rec));
      rec = null; lat.statsOn = false; lat.stat = idle; lat.chiOn = false; lat.cstat = null;
      lat.acOn = false; lat.ac = null; lat.acBuf = null;
    }
    function openStats() {
      const k = keyOf(P);
      rec = data.get(k);
      if (!rec) { rec = newRecord(P); data.set(k, rec); }
      const eq = equilSweeps(P.N, P.T, P.J);
      lat.tEq = lat.t + eq;
      lat.ac = rec.ac; lat.acBuf = newAcBuf(); lat.acOn = true; rec.ac.eq += eq;   // relaxation: all T
      if (P.T < Tc(P.J)) {                        // ordered phase: count magnetization flips
        lat.stat = rec; lat.statsOn = true; lat.tLast = lat.t;
      } else {                                    // disordered phase: sample fluctuations of m
        lat.cstat = rec.chi; lat.chiOn = true; rec.chi.eq += eq;
      }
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
        const cost = T < Tc(P.J) ? Math.log(N * N) + 2 * N * betaSigma(T, P.J)
                                 : Math.log(N * N) + Math.log(equilSweeps(N, T, P.J));
        pts.push({ N, T, cost });
      }
      pts.sort((u, v) => u.cost - v.cost);       // cheapest first
      scan = { pts, i: -1, target: cfg.target, chiErr: cfg.chiErr || 0.02, relErr: cfg.relErr || 0.25, maxMs: cfg.maxSeconds * 1000, tStart: 0 };
      running = true;
      scanNext();
    }
    function scanNext() {
      for (scan.i++; scan.i < scan.pts.length; scan.i++) {
        const pt = scan.pts[scan.i];
        applyParams({ N: pt.N, T: pt.T }, { fresh: true, immediate: true });
        if (!pointSatisfied()) { scan.tStart = now(); return; }
      }
      scan = null; running = false; frameDue = true; dataDirty = true;
    }
    function pointSatisfied() {
      const rx = relaxOf(rec), relOk = !!rx && !rx.bound && rx.rel <= scan.relErr;
      if (P.T < Tc(P.J)) return flipsOf(rec) >= scan.target && relOk;
      const c = chiOf(rec);
      return !!c && c.batches >= 16 && c.rel <= scan.chiErr && relOk;
    }
    function scanPointDone() {
      if (pointSatisfied()) return true;
      if (now() - scan.tStart >= scan.maxMs) {
        if (P.T < Tc(P.J) && flipsOf(rec) === 0) rec.capped = true;   // keep as a lower bound: tau > t_obs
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
        if (!rec && !scan && t0 >= statsResumeAt) openStats();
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
        if (lat.statsOn || lat.chiOn || lat.acOn) dataDirty = true;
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
        running, rate: running ? rate : 0, statsOn: lat.statsOn || lat.chiOn, tEq: lat.tEq,
        rec: rec ? copyRecord(rec) : null,
        trace: { min: lat.trMin.slice(0, len), max: lat.trMax.slice(0, len), len, bsize: lat.bsize,
                 t0: lat.trT0 },
        scan: scan ? { i: scan.i, total: scan.pts.length, target: scan.target, chiErr: scan.chiErr, relErr: scan.relErr,
                       elapsed: now() - scan.tStart, maxMs: scan.maxMs } : null
      });
    }
    function postData() {
      post({ type: 'data', records: Array.from(data.values()).map(copyRecord) });
    }

    function receive(msg) {
      switch (msg.type) {
        case 'init':
          if (msg.records) for (const r of msg.records) { if (!r.chi) r.chi = newChi(); if (!r.ac) r.ac = newAc(); data.set(keyOf(r), r); }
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
          if (rec) {
            const fresh = newRecord(P); data.set(keyOf(P), fresh); rec = fresh;
            if (lat.statsOn) lat.stat = rec;
            if (lat.chiOn) lat.cstat = rec.chi;
            if (lat.acOn) { lat.ac = rec.ac; lat.acBuf = newAcBuf(); }
          }
          dataDirty = true; lastData = 0; frameDue = true;
          break;
        }
      }
      schedule(0);
    }
    return { receive };
  }

  return { Tc, mSpont, betaSigma, xiAbove, equilSweeps, Lattice, createActor, keyOf, flipsOf, tobsOf, chiOf,
           newAc, newAcBuf, acAdd, acFunction, relaxOf, AC_P, AC_LEVELS, TC_OVER_J };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = IsingCore;
