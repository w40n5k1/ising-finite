// Integrated autocorrelation time of m across Tc with the simulator's engine (js/ising-core.js).
// Points on a grid of the scaling variable x = tL, t = (T - Tc)/Tc, for several L.
// Usage: node relax_scan.js <part> <nparts> <out.jsonl>
// Each point runs until the relative error of tau_int is <= TARGET or BUDGET attempts are spent.
'use strict';
const fs = require('fs');
const path = require('path');
const C = require(path.join(__dirname, '..', '..', 'js', 'ising-core.js'));

const J = 1, DYN = 'metropolis', TARGET = 0.15, BUDGET = 1e10;
const Ls = [8, 12, 16, 24, 32];
const Xs = [-2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 3, 4];
const TC = C.Tc(J);
const [part, nparts, out] = [+process.argv[2], +process.argv[3], process.argv[4]];

const pts = [];
for (const L of Ls) for (const x of Xs) pts.push({ L, x, T: TC * (1 + x / L), cost: L * L * Math.pow(L, 2.17) * Math.exp(Math.max(0, -3.5 * x)) });
pts.sort((a, b) => b.cost - a.cost);
for (const p of pts.filter((_, i) => i % nparts === part)) {
  const seed = (p.L * 7919 + Math.round((p.x + 10) * 100) * 104729 + 99) >>> 0;
  const lat = new C.Lattice(p.L, seed);
  lat.setParams(J, 0, p.T, DYN);
  lat.setThreshold(0.7 * C.mSpont(p.T, J));
  const eq = C.equilSweeps(p.L, p.T, J);
  lat.run(eq);
  const rec = { N: p.L, T: p.T, J, h: 0, ac: C.newAc() };
  lat.ac = rec.ac; lat.acBuf = C.newAcBuf(); lat.acOn = true; lat.tEq = lat.t;
  const n = p.L * p.L, chunk = Math.max(1000, Math.round(5e6 / n));
  const t0 = Date.now();
  let sweeps = 0, r = null;
  while (true) {
    lat.run(chunk); sweeps += chunk;
    r = C.relaxOf(rec);
    if ((r && !r.bound && r.rel <= TARGET) || sweeps * n >= BUDGET) break;
  }
  const m2 = rec.ac.s2 / rec.ac.n;
  const o = { L: p.L, x: p.x, T: p.T, t: (p.T - TC) / TC, dyn: DYN, seed, equil: eq, sweeps,
    tau_int: r ? r.tau : null, rel_err: r ? r.rel : null, window: r ? r.W : null, bound: r ? r.bound : true,
    m2, wall_s: (Date.now() - t0) / 1000 };
  fs.appendFileSync(out, JSON.stringify(o) + '\n');
  console.log(`L=${p.L} x=${p.x} T=${p.T.toFixed(4)} tau_int=${o.tau_int && o.tau_int.toFixed(1)} +-${o.rel_err && (100 * o.rel_err).toFixed(1)}% wall=${o.wall_s}s`);
}
