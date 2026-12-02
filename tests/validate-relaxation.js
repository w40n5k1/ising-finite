// Validation of the relaxation-time measurement (multi-tau correlator + Sokal window).
// Run from the repository root:  node tests/validate-relaxation.js [direct|flip|tc]
//   direct: correlator tau_int against a direct O(n W) autocorrelation of the stored m(t) series
//   flip  : below Tc, tau_int of m against tau_flip/2 measured in the same run
//   tc    : at Tc, growth of tau_int with N (expect z ~ 2.17 for single-spin-flip dynamics)
'use strict';
const C = require('../js/ising-core.js');
const which = process.argv[2] || 'all';

function run(L, T, sweeps, seed, keep, theta) {
  const lat = new C.Lattice(L, seed), J = 1;
  lat.setParams(J, 0, T, 'metropolis');
  lat.setThreshold((theta || 0.7) * C.mSpont(T, J));
  lat.run(C.equilSweeps(L, T, J));
  const rec = { N: L, T, J, h: 0, ac: C.newAc(), tP: 0, tM: 0, nPM: 0, nMP: 0 };
  lat.ac = rec.ac; lat.acBuf = C.newAcBuf(); lat.acOn = true; lat.tEq = lat.t;
  lat.stat = rec; lat.statsOn = T < C.Tc(J); lat.tLast = lat.t;
  const series = keep ? new Float64Array(sweeps) : null;
  for (let i = 0; i < sweeps; i++) { lat.run(1); if (keep) series[i] = lat.M / (L * L); }
  return { rec, series };
}

function directTau(x, c) {
  const n = x.length; let m2 = 0;
  for (let i = 0; i < n; i++) m2 += x[i] * x[i];
  m2 /= n;
  let tau = 0.5;
  for (let t = 1; t < n / 10; t++) {
    let s = 0; for (let i = 0; i + t < n; i++) s += x[i] * x[i + t];
    tau += s / (n - t) / m2;
    if (t >= c * tau) return { tau, W: t, rel: Math.sqrt(2 * (2 * t + 1) / n) };
  }
  return null;
}

if (which === 'all' || which === 'direct') {
  console.log('--- correlator vs direct autocorrelation of the same series ---');
  for (const [L, T, n] of [[16, 2.6, 400000], [16, 2.35, 600000], [8, 2.27, 600000], [6, 2.0, 1500000]]) {
    const { rec, series } = run(L, T, n, 1000 + L, true);
    const a = C.relaxOf(rec), d = directTau(series, 6);
    console.log(`L=${L} T=${T}: correlator tau_int = ${a.tau.toFixed(2)} (W=${a.W}, +-${(100 * a.rel).toFixed(1)}%)   direct = ${d.tau.toFixed(2)} (W=${d.W})   ratio ${(a.tau / d.tau).toFixed(4)}`);
  }
}
if (which === 'all' || which === 'flip') {
  console.log('--- below Tc: tau_int(m) vs tau_flip/2 in the same run (ratio expected ~ <|m|>^2/<m^2> < 1) ---');
  for (const [L, T, n] of [[6, 1.9, 4e6], [8, 2.0, 4e6], [12, 2.1, 4e6]]) {
    const { rec } = run(L, T, n, 2000 + L, false);
    const a = C.relaxOf(rec), flips = rec.nPM + rec.nMP, tf = (rec.tP + rec.tM) / flips;
    console.log(`L=${L} T=${T}: tau_int = ${a.tau.toFixed(1)} +- ${(100 * a.rel).toFixed(1)}%   tau_flip/2 = ${(tf / 2).toFixed(1)} +- ${(100 / Math.sqrt(flips)).toFixed(1)}%   ratio ${(2 * a.tau / tf).toFixed(3)}`);
  }
}
if (which === 'all' || which === 'tc') {
  console.log('--- at Tc: tau_int(m) vs N, Metropolis ---');
  const Tc = C.Tc(1), rows = [];
  for (const L of [6, 8, 12, 16, 24, 32]) {
    const n = Math.round(4000 * 0.6 * Math.pow(L, 2.17));
    const { rec } = run(L, Tc, n, 3000 + L, false);
    const a = C.relaxOf(rec);
    rows.push([L, a.tau, a.rel]);
    console.log(`L=${L}: tau_int = ${a.tau.toFixed(1)} +- ${(100 * a.rel).toFixed(1)}%  (${n} sweeps, W=${a.W})`);
  }
  for (let i = 1; i < rows.length; i++)
    console.log(`  local z (L=${rows[i - 1][0]}->${rows[i][0]}): ${(Math.log(rows[i][1] / rows[i - 1][1]) / Math.log(rows[i][0] / rows[i - 1][0])).toFixed(3)}`);
}
