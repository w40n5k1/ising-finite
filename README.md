# ising-finite

Interactive simulation of the two-dimensional Ising model on an N × N torus, built to study
finite-size effects below the critical temperature: how long the ordered state survives before
the bulk magnetization reverses, as a function of temperature T and linear size N.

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
- **Scan.** Runs a grid of (N, T) points below T_c and plots τ against T (one curve per N) and
  against N (one curve per T), with a fitted guide A·N^α·exp(2σN/T) using Onsager's exact
  interface tension σ = 2J + T ln tanh(J/T).

Data are kept in the browser (localStorage) and can be exported as CSV.

## Validation

`node tests/validate-engine.js static|gap|scaling` (Node ≥ 18, no dependencies):

- equilibrium energy and ⟨|m|⟩ on the 4 × 4 torus against exact enumeration of all 2¹⁶ states;
- flip time on the 4 × 4 torus against 2/(spectral gap) of the exact single-spin-flip transition
  matrix;
- growth of ln τ with N at fixed T against Onsager's 2σ/T.

Results are summarized in the notes.

## Layout

| Path | Contents |
|---|---|
| `index.html`, `css/`, `js/app.js` | page and user interface |
| `js/ising-core.js` | exact formulas, Monte Carlo engine, simulation actor (browser and Node) |
| `js/worker.js` | runs the engine in a Web Worker |
| `tests/` | validation against exact results |
| `paper/` | LaTeX source, figures, data and scripts of the PDF notes |
