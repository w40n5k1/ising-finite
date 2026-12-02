# ising-finite

Interactive simulation of the two-dimensional Ising model on an N × N torus, built to study
finite-size effects on both sides of the critical temperature T_c:

- below T_c, how long the ordered state survives before the bulk magnetization reverses;
- at and above T_c, the size of the magnetization fluctuations (susceptibility χ = N²⟨m²⟩/T),

each as a function of temperature T and linear size N.

**Run it:** https://w40n5k1.github.io/ising-finite/

**Background notes (PDF):** [paper/finite-size-ising.pdf](paper/finite-size-ising.pdf)

## Model and dynamics

H = −J Σ⟨ij⟩ sᵢsⱼ − h Σᵢ sᵢ on an N × N square lattice with periodic boundaries, k_B = 1.
Single-spin-flip Metropolis or Glauber (heat-bath) dynamics at randomly chosen sites.
Time is counted in Monte Carlo sweeps (1 MCS = N² attempts).

## What is measured

- **Flip.** The system is in the + state once m > θ·m_sp(T) and in the − state once
  m < −θ·m_sp(T); between the thresholds it keeps its last state. m_sp is Onsager–Yang's exact
  spontaneous magnetization of the infinite lattice. θ = 0.7 by default: near m = 0 the dominant
  configurations are strips bounded by two winding interfaces, m diffuses freely there, and a
  threshold inside that interval counts recrossings as flips.
- **Flip time.** τ = (observed time) / (number of flips), pooled over all time spent at the same
  parameters (maximum-likelihood estimate for exponential residence times), relative standard
  error 1/√n.
- **Fluctuations (T ≥ T_c).** m is sampled once per sweep after an equilibration period of
  200 + 3ℓ^2.17 sweeps, ℓ = min(N, ξ∞); the page reports χ = N²⟨m²⟩/T, the rms magnetization
  and the Binder ratio, with errors from batch means. ξ∞ is the exact axial correlation length
  of the infinite lattice.
- **Relaxation time (all T).** The autocorrelation function of m is accumulated on the fly with a
  multi-tau correlator; the page reports the integrated autocorrelation time τ_int with Sokal's
  self-consistent window (W ≥ 6τ_int) and the Madras–Sokal error. Below T_c, τ_int ≈ τ/2 (the
  reversals dominate); at T_c, τ_int ∝ N^z with z ≈ 2.17; above T_c it saturates for N ≫ ξ∞.
  Its plots (against T, against N, and in the scaling form τ_int N^(−z) against N(T − T_c)/T_c)
  join the two regimes in a single finite-size-scaling picture.
- **Scan.** Runs a grid of (N, T) points on either side of T_c. Plots: τ against T (one curve per N)
  and against N (one curve per T), with a fitted guide A·N^α·exp(2σN/T) using Onsager's exact
  interface tension σ = 2J + T ln tanh(J/T); χ against T (optionally in finite-size-scaling
  form χN^(−7/4) against N(T − T_c)/T_c) and against N on log–log axes with the slope γ/ν = 7/4.

Data are kept in the browser (localStorage) and can be exported as CSV.

## Validation

`node tests/validate-engine.js static|gap|scaling` (Node ≥ 18, no dependencies):

- equilibrium energy and ⟨|m|⟩ on the 4 × 4 torus against exact enumeration of all 2¹⁶ states;
- flip time on the 4 × 4 torus against 2/(spectral gap) of the exact single-spin-flip transition
  matrix (θ = 0.7: within 0.7 %, four independent runs pooled);
- growth of ln τ with N at fixed T against Onsager's 2σ/T;
- `node tests/validate-relaxation.js direct|flip|tc`: the correlator against a direct autocorrelation of the
  same series (agreement within 1.3 %), τ_int against τ/2 below T_c, and τ_int ∝ N^z at T_c.

Results are summarized in the notes.

## Layout

| Path | Contents |
|---|---|
| `index.html`, `css/`, `js/app.js` | page and user interface |
| `js/ising-core.js` | exact formulas, Monte Carlo engine, simulation actor (browser and Node) |
| `js/worker.js` | runs the engine in a Web Worker |
| `tests/` | validation against exact results |
| `paper/` | the PDF notes, their LaTeX source, figures, data and the scripts that produce them |

## Reproducing the figures in the notes

From `paper/`: `python3 scripts/cmax.py` (exact finite-torus specific heat, Kaufman 1949),
`sh scripts/run_binder.sh` (Wolff cluster Monte Carlo, needs a C compiler),
`node scripts/flip_scan.js 0 1 data/flip_times.jsonl` (flip times with the simulator's engine, about an hour on
one core),
`node scripts/relax_scan.js 0 1 data/relaxation.jsonl` (relaxation times across T_c, about an hour on one core), then `python3 scripts/make_figures.py` and `latexmk -pdf finite-size-ising.tex`.

---
Bruno Mota · [metaBIO](https://metabio.netlify.app/), Instituto de Física, UFRJ

## License

MIT, see [LICENSE](LICENSE).
