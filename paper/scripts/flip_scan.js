// Magnetization-reversal times tau(T, L) with the simulator's own engine (js/ising-core.js).
// Usage: node flip_scan.js <part> <nparts> <out.jsonl>
// Each (T, L) point runs until TARGET flips are observed or the attempt budget is spent.
// Output: one JSON object per point, appended to out.jsonl.
'use strict';
const fs = require('fs');
const path = require('path');
const C = require(path.join(__dirname, '..', '..', 'js', 'ising-core.js'));

const J = 1, H = 0, DYN = 'metropolis', THETA = 0.7;
const TARGET = 4000;          // flips per point
const BUDGET = 2e10;          // spin-flip attempts per point (cap)
const BURN = 2000;            // sweeps discarded before counting
const GRID = {
  1.9: [4, 6, 8, 10, 12],
  2.0: [4, 6, 8, 10, 12, 14, 16],
  2.1: [4, 6, 8, 10, 12, 14, 16, 18, 20],
  2.2: [4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24],
};

const [part, nparts, out] = [+process.argv[2], +process.argv[3], process.argv[4]];
const pts = [];
for (const T of Object.keys(GRID)) for (const L of GRID[T]) pts.push({ T: +T, L });
// approximate cost ~ L^2 * L^2 exp(2 sigma L / T); deal round-robin from most to least expensive
pts.forEach(p => { p.cost = Math.min(BUDGET, TARGET * p.L ** 4 * Math.exp(2 * C.betaSigma(p.T, J) * p.L)); });
pts.sort((a, b) => b.cost - a.cost);
const mine = pts.filter((_, i) => i % nparts === part);

for (const p of mine) {
  const seed = (Math.round(p.T * 1000) * 7919 + p.L * 104729 + 12345) >>> 0;
  const lat = new C.Lattice(p.L, seed);
  lat.setParams(J, H, p.T, DYN);
  lat.setThreshold(THETA * C.mSpont(p.T, J));
  lat.run(BURN);
  lat.statsOn = true; lat.tLast = lat.t;
  const n = p.L * p.L, chunk = Math.max(1, Math.round(2e6 / n));
  const t0 = Date.now();
  let sweeps = 0;
  while (true) {
    lat.run(chunk); sweeps += chunk;
    const s = lat.stat;
    if (s.nPM + s.nMP >= TARGET || sweeps * n >= BUDGET) break;
  }
  const s = lat.stat, flips = s.nPM + s.nMP, tobs = s.tP + s.tM;
  const rec = { T: p.T, L: p.L, J, h: H, dyn: DYN, theta: THETA, seed, burn: BURN,
    sweeps, attempts: sweeps * n, nPM: s.nPM, nMP: s.nMP, tP: s.tP, tM: s.tM,
    flips, tobs, tau: tobs / flips, rel_err: 1 / Math.sqrt(flips),
    wall_s: (Date.now() - t0) / 1000 };
  fs.appendFileSync(out, JSON.stringify(rec) + '\n');
  console.log(`T=${p.T} L=${p.L} tau=${rec.tau.toExponential(3)} flips=${flips} wall=${rec.wall_s}s`);
}
