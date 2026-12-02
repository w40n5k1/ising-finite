// Validation of the engine against exact results.
// Run from the repository root:  node tests/validate-engine.js [static|gap|scaling|all]
//   static : 4x4 torus equilibrium averages, exact enumeration vs Monte Carlo
//   gap    : 4x4 torus flip time vs 2/(spectral gap) of the exact transition matrix
//   scaling: flip time vs N at T = 2.0, 2.1 against Onsager's 2*sigma/T (slow, ~10 min)
const IsingCore = require('../js/ising-core.js');
const { Lattice, Tc, mSpont, betaSigma } = IsingCore;

// ---------- exact enumeration of the 4x4 torus ----------
const N = 4, n = 16, NS = 1 << n;
const right = [], down = [];
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  right.push(y * N + (x + 1) % N); down.push(((y + 1) % N) * N + x);
}
const nbs = [];
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++)
  nbs.push([y * N + (x + 1) % N, y * N + (x + N - 1) % N, ((y + 1) % N) * N + x, ((y + N - 1) % N) * N + x]);
const spin = (x, i) => ((x >> i) & 1) ? 1 : -1;
const bondSum = new Int16Array(NS), mag = new Int16Array(NS);
for (let x = 0; x < NS; x++) {
  let b = 0, m = 0;
  for (let i = 0; i < n; i++) { const s = spin(x, i); m += s; b += s * (spin(x, right[i]) + spin(x, down[i])); }
  bondSum[x] = b; mag[x] = m;
}
function exactAverages(J, h, T) {
  let Z = 0, E = 0, absM = 0;
  for (let x = 0; x < NS; x++) {
    const e = -J * bondSum[x] - h * mag[x], w = Math.exp(-(e + 2 * J * n) / T);
    Z += w; E += w * e; absM += w * Math.abs(mag[x]);
  }
  return { e: E / Z / n, absm: absM / Z / n };
}
// slowest odd relaxation mode of the single-flip chain, by power iteration in the odd sector
function exactTauFlip(J, T, dyn) {
  const pi = new Float64Array(NS);
  for (let x = 0; x < NS; x++) pi[x] = Math.exp((J * bondSum[x] - 2 * J * n) / T);
  const pflip = new Float64Array(NS * n);
  for (let x = 0; x < NS; x++) for (let i = 0; i < n; i++) {
    const s = spin(x, i); let nn = 0; for (const j of nbs[i]) nn += spin(x, j);
    const dE = 2 * s * J * nn;
    pflip[x * n + i] = (dyn === 'glauber' ? 1 / (1 + Math.exp(dE / T)) : (dE <= 0 ? 1 : Math.exp(-dE / T))) / n;
  }
  let f = new Float64Array(NS), g = new Float64Array(NS);
  for (let x = 0; x < NS; x++) f[x] = mag[x];
  let lam = 0, prev = -1;
  for (let it = 0; it < 200000; it++) {
    for (let x = 0; x < NS; x++) {
      let acc = f[x], fx = f[x];
      for (let i = 0; i < n; i++) acc += pflip[x * n + i] * (f[x ^ (1 << i)] - fx);
      g[x] = acc;
    }
    let num = 0, den = 0;
    for (let x = 0; x < NS; x++) { num += pi[x] * f[x] * g[x]; den += pi[x] * f[x] * f[x]; }
    lam = num / den;
    const norm = Math.sqrt(den);
    for (let x = 0; x < NS; x++) g[x] /= norm;
    [f, g] = [g, f];
    if (it % 50 === 0) { if (Math.abs((1 - lam) - (1 - prev)) < 1e-10 * (1 - lam)) break; prev = lam; }
  }
  const tauRelax = -1 / (n * Math.log(lam));   // sweeps
  return { lam, tauRelax, tauFlip: 2 * tauRelax };
}

function mcAverages(J, h, T, dyn, sweeps, seed) {
  const L = new Lattice(4, seed); L.setParams(J, h, T, dyn); L.setThreshold(0);
  L.run(2000);
  let e = 0, am = 0;
  for (let k = 0; k < sweeps; k++) { L.run(1); e += L.energy(J, h); am += Math.abs(L.M); }
  return { e: e / sweeps / n, absm: am / sweeps / n };
}
function measureTau(Nn, J, h, T, dyn, theta, sweeps, seed) {
  const L = new Lattice(Nn, seed); L.setParams(J, h, T, dyn);
  L.setThreshold(theta * mSpont(T, J)); L.statsOn = true;
  const t0 = Date.now();
  L.run(sweeps);
  const st = L.stat, flips = st.nPM + st.nMP, tobs = st.tP + st.tM;
  return { tau: tobs / flips, flips, tobs, rel: 1 / Math.sqrt(flips), secs: (Date.now() - t0) / 1000,
           tauP: st.tP / st.nPM, tauM: st.tM / st.nMP };
}

const which = process.argv[2] || 'all';
if (which === 'all' || which === 'static') {
  console.log('--- 4x4 equilibrium averages: exact enumeration vs Monte Carlo (4e6 sweeps) ---');
  for (const [J, h, T] of [[1, 0, 2.5], [1, 0, 2.0], [1, 0.05, 2.3], [1.5, -0.1, 3.0]]) for (const dyn of ['metropolis', 'glauber']) {
    const ex = exactAverages(J, h, T), mc = mcAverages(J, h, T, dyn, 4e6, 12345);
    console.log(`J=${J} h=${h} T=${T} ${dyn.padEnd(10)}  e: exact ${ex.e.toFixed(5)} mc ${mc.e.toFixed(5)}   <|m|>: exact ${ex.absm.toFixed(5)} mc ${mc.absm.toFixed(5)}`);
  }
}
if (which === 'all' || which === 'gap') {
  console.log('--- 4x4 flip time: 2/(spectral gap) vs measured threshold-crossing time, 4 independent seeds pooled ---');
  const rows = [];
  for (const T of [1.5, 1.8]) for (const dyn of ['metropolis', 'glauber']) {
    const ex = exactTauFlip(1, T, dyn);
    for (const theta of [0.5, 0.7]) {
      let tobs = 0, flips = 0;
      for (const seed of [777, 778, 779, 780]) { const m = measureTau(4, 1, 0, T, dyn, theta, 3e7, seed); tobs += m.tobs; flips += m.flips; }
      const tau = tobs / flips, err = tau / Math.sqrt(flips), z = (tau - ex.tauFlip) / err;
      rows.push({ T, dyn, theta, exact: ex.tauFlip, tau, err, flips });
      console.log(`T=${T} ${dyn.padEnd(10)} theta=${theta}  exact 2/gap = ${ex.tauFlip.toFixed(1)}   measured = ${tau.toFixed(1)} +- ${err.toFixed(1)}  (${flips} flips)  deviation ${(100 * (tau / ex.tauFlip - 1)).toFixed(2)}% = ${z.toFixed(2)} sigma`);
    }
  }
  if (process.env.GAP_JSON) require('fs').writeFileSync(process.env.GAP_JSON, JSON.stringify(rows, null, 1));
}
if (which === 'all' || which === 'scaling') {
  console.log('--- flip time vs N, Metropolis, theta = 0.7; slope of ln(tau) vs N against 2*sigma/T ---');
  for (const T of [2.0, 2.1]) {
    const rows = [];
    for (const Nn of [4, 6, 8, 10, 12, 14, 16]) {
      const budget = 2.5e9;                       // spin-flip attempts
      const m = measureTau(Nn, 1, 0, T, 'metropolis', 0.7, Math.round(budget / (Nn * Nn)), 4242 + Nn);
      rows.push({ N: Nn, ...m });
      console.log(`T=${T} N=${String(Nn).padStart(2)}  tau = ${m.tau.toExponential(3)} +- ${(100 * m.rel).toFixed(1)}%  flips=${m.flips}  ${(m.tobs * Nn * Nn / m.secs / 1e6).toFixed(1)} M attempts/s`);
    }
    const bs = 2 * betaSigma(T, 1);
    for (let k = 1; k < rows.length; k++) {
      const a = rows[k - 1], b = rows[k];
      console.log(`   local slope N=${a.N}->${b.N}: ${(Math.log(b.tau / a.tau) / (b.N - a.N)).toFixed(3)}   (Onsager 2*sigma/T = ${bs.toFixed(3)})`);
    }
  }
}
