"""Figures for paper/finite-size-ising.tex. Run from paper/:  python3 scripts/make_figures.py
Inputs: data/specific_heat_curves.json, data/specific_heat_peaks.json (scripts/cmax.py),
        data/binder.txt (scripts/run_binder.sh), data/flip_times.jsonl (scripts/flip_scan.js)."""
import json, sys
import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.ticker
sys.path.insert(0, 'scripts')
from exact_torus import KC

TC = 1 / KC
A0 = (2 / np.pi) * (2 * KC) ** 2
plt.rcParams.update({'font.family': 'serif', 'mathtext.fontset': 'cm', 'font.size': 9, 'axes.labelsize': 9,
                     'legend.fontsize': 7.5, 'xtick.labelsize': 8, 'ytick.labelsize': 8, 'axes.linewidth': 0.6,
                     'xtick.major.width': 0.6, 'ytick.major.width': 0.6, 'lines.linewidth': 1.2,
                     'savefig.bbox': 'tight', 'savefig.pad_inches': 0.02})
BLUES = ['#9dc8f7', '#84b9f3', '#4f97e6', '#2370cd', '#1757ac', '#0a2a5c']
ORANGES = ['#ff9a67', '#e36a1f', '#b14c03', '#7e3400']


def beta_sigma(T):
    K = 1 / T
    return 2 * K + np.log(np.tanh(K))


def fig_specific_heat():
    cur = json.load(open('data/specific_heat_curves.json'))
    pk = json.load(open('data/specific_heat_peaks.json'))
    T = np.array(cur['T'])
    fig, (a, b) = plt.subplots(1, 2, figsize=(6.6, 2.6), gridspec_kw={'width_ratios': [1.25, 1]})
    a.plot(T, cur['inf'], color='0.35', lw=1.0, ls='--', label=r'$L=\infty$')
    for i, L in enumerate([8, 16, 32, 64, 128]):
        a.plot(T, cur[str(L)], color=BLUES[i + 1], lw=1.0 + 0.15 * i, label=f'$L={L}$')
    a.axvline(TC, color='0.6', lw=0.6)
    a.set_xlim(2.0, 2.7); a.set_ylim(0, 3.0)
    a.set_xlabel(r'$k_BT/J$'); a.set_ylabel(r'$c = C/(Nk_B)$')
    a.legend(frameon=False, loc='upper right')
    a.text(0.03, 0.94, '(a)', transform=a.transAxes, va='top')
    Ls = np.array([r['L'] for r in pk]); cm = np.array([r['cmax'] for r in pk]); ctc = np.array([r['c_at_Tc'] for r in pk])
    sh = np.array([r['shift'] for r in pk])
    b.plot(1 / Ls, cm - A0 * np.log(Ls), 'o-', color=BLUES[3], ms=3, label=r'$c_{\max}-A_0\ln L$')
    b.plot(1 / Ls, ctc - A0 * np.log(Ls), 's-', color=BLUES[1], ms=3, label=r'$c(T_c)-A_0\ln L$')
    b.plot(1 / Ls, Ls * sh, '^-', color=ORANGES[1], ms=3, label=r'$L\,(T_{\max}-T_c)/T_c$')
    b.set_xlabel(r'$1/L$'); b.set_xlim(0, 0.13); b.set_ylim(0.05, 0.42)
    b.legend(frameon=False, loc='lower right')
    b.text(0.03, 0.94, '(b)', transform=b.transAxes, va='top')
    fig.tight_layout(w_pad=1.2)
    fig.savefig('figures/fig1_specific_heat.pdf')


def fig_binder():
    d = np.loadtxt('data/binder.txt')
    fig, a = plt.subplots(figsize=(3.6, 2.7))
    Ls = sorted(set(d[:, 0].astype(int)))
    for i, L in enumerate(Ls):
        r = d[d[:, 0] == L]
        a.errorbar(r[:, 1], r[:, 10], yerr=r[:, 11], fmt='o-', ms=2.5, lw=1.0, capsize=0, color=BLUES[i + 1], label=f'$L={L}$')
    a.axvline(TC, color='0.6', lw=0.6); a.axhline(0.61069, color='0.6', lw=0.6, ls='--')
    a.set_xlabel(r'$k_BT/J$'); a.set_ylabel(r'$U_L = 1-\langle m^4\rangle/3\langle m^2\rangle^2$')
    a.legend(frameon=False, loc='lower left')
    fig.tight_layout()
    fig.savefig('figures/fig2_binder.pdf')


def fig_fluct():
    d = np.loadtxt('data/binder.txt')
    fig, (a, b) = plt.subplots(1, 2, figsize=(6.6, 2.8))
    Ls = sorted(set(d[:, 0].astype(int)))
    for i, T in enumerate([2.27, 2.29, 2.31, 2.34]):
        r = d[np.isclose(d[:, 1], T)]
        L = r[:, 0]; chi = L * L * r[:, 6] / T; e = L * L * r[:, 7] / T
        a.errorbar(L, chi, yerr=e, fmt='o-', ms=3, lw=1.0, capsize=0, color=ORANGES[i], label=f'$T={T:.2f}$')
    LL = np.array([8, 128.0]); r0 = d[np.isclose(d[:, 1], 2.27) & (d[:, 0] == 8)][0]
    a.plot(LL, 1.8 * 64 * r0[6] / 2.27 * (LL / 8) ** 1.75, color='0.45', lw=0.9, ls='--', label=r'$\propto L^{7/4}$')
    a.set_xscale('log', base=2); a.set_yscale('log')
    a.set_xticks(Ls); a.xaxis.set_major_formatter(matplotlib.ticker.FuncFormatter(lambda v, _: f'{v:g}'))
    a.set_xlabel(r'$L$'); a.set_ylabel(r'$\chi_L = L^2\langle m^2\rangle/k_BT$')
    a.legend(frameon=False, loc='upper left')
    a.text(0.96, 0.05, '(a)', transform=a.transAxes, ha='right')
    for i, L in enumerate(Ls):
        r = d[d[:, 0] == L]
        T, m2, m2e = r[:, 1], r[:, 6], r[:, 7]
        b.errorbar((T - TC) / TC * L, L ** 0.25 * m2 / T, yerr=L ** 0.25 * m2e / T, fmt='o-', ms=2.5, lw=1.0, capsize=0, color=BLUES[i + 1], label=f'$L={L}$')
    b.axvline(0, color='0.6', lw=0.6)
    b.set_yscale('log'); b.set_xlim(-4.2, 4.2)
    b.yaxis.set_major_locator(matplotlib.ticker.FixedLocator([0.05, 0.1, 0.2, 0.5, 1.0]))
    b.yaxis.set_major_formatter(matplotlib.ticker.FuncFormatter(lambda v, _: f'{v:g}'))
    b.yaxis.set_minor_formatter(matplotlib.ticker.NullFormatter())
    b.set_xlabel(r'$tL$,  $t=(T-T_c)/T_c$'); b.set_ylabel(r'$\chi_L L^{-7/4}$')
    b.legend(frameon=False, loc='lower left', ncol=1)
    b.text(0.96, 0.94, '(b)', transform=b.transAxes, ha='right', va='top')
    fig.tight_layout(w_pad=1.2)
    fig.savefig('figures/fig4_fluctuations.pdf')


Z = 2.1665


def fig_relax():
    rows = [json.loads(l) for l in open('data/relaxation.jsonl')]
    rows = [r for r in rows if r['tau_int'] and not r['bound'] and r['rel_err'] <= 0.5]
    Ls = sorted(set(r['L'] for r in rows))
    fig, (a, b) = plt.subplots(1, 2, figsize=(6.6, 2.8))
    xs = sorted(set(r['x'] for r in rows))
    for i, L in enumerate(Ls):
        rs = sorted([r for r in rows if r['L'] == L], key=lambda r: r['x'])
        x = np.array([r['t'] * L for r in rs]); y = np.array([r['tau_int'] * L ** -Z for r in rs]); e = np.array([r['rel_err'] for r in rs])
        b.errorbar(x, y, yerr=[y * (1 - np.exp(-e)), y * (np.exp(e) - 1)], fmt='o-', ms=3, lw=1.0, capsize=0, color=BLUES[i + 1], label=f'$L={L}$')
    for j, xv in enumerate([-1, 0, 2]):
        rs = sorted([r for r in rows if r['x'] == xv], key=lambda r: r['L'])
        if len(rs) < 2: continue
        L = np.array([r['L'] for r in rs]); y = np.array([r['tau_int'] for r in rs]); e = np.array([r['rel_err'] for r in rs])
        a.errorbar(L, y, yerr=[y * (1 - np.exp(-e)), y * (np.exp(e) - 1)], fmt='o-', ms=3, lw=1.0, capsize=0, color=ORANGES[j], label=f'$tL={xv:g}$')
    rs0 = sorted([r for r in rows if r['x'] == 0], key=lambda r: r['L'])
    if rs0:
        LL = np.array([rs0[0]['L'], rs0[-1]['L']], float)
        a.plot(LL, rs0[0]['tau_int'] * (LL / LL[0]) ** Z, color='0.45', lw=0.9, ls='--', label=r'$\propto L^{z}$')
    a.set_xscale('log', base=2); a.set_yscale('log')
    a.set_xticks(Ls); a.xaxis.set_major_formatter(matplotlib.ticker.FuncFormatter(lambda v, _: f'{v:g}'))
    a.set_xlabel(r'$L$'); a.set_ylabel(r'$\tau_{\rm int}$ of $m$ (MCS)')
    a.legend(frameon=False, loc='upper left')
    a.text(0.96, 0.05, '(a)', transform=a.transAxes, ha='right')
    b.set_yscale('log'); b.axvline(0, color='0.6', lw=0.6)
    b.set_xlabel(r'$tL$'); b.set_ylabel(r'$\tau_{\rm int}\,L^{-z}$')
    b.legend(frameon=False, loc='upper right')
    b.text(0.04, 0.05, '(b)', transform=b.transAxes)
    fig.tight_layout(w_pad=1.2)
    fig.savefig('figures/fig5_relaxation.pdf')


def flip_data():
    rows = [json.loads(l) for l in open('data/flip_times.jsonl')]
    out = {}
    for r in rows:
        out.setdefault(r['T'], []).append(r)
    for T in out:
        out[T].sort(key=lambda r: r['L'])
    return out


def fit_alpha(rs, T):
    """Weighted LSQ of ln tau - 2 sigma L / T = a + alpha ln L (weights = flips). Returns a, alpha, alpha_err."""
    L = np.array([r['L'] for r in rs], float); tau = np.array([r['tau'] for r in rs]); n = np.array([r['flips'] for r in rs], float)
    y = np.log(tau) - 2 * beta_sigma(T) * L
    X = np.vstack([np.ones_like(L), np.log(L)]).T
    W = np.diag(n)
    cov = np.linalg.inv(X.T @ W @ X)
    a, alpha = cov @ X.T @ W @ y
    return a, alpha, np.sqrt(cov[1, 1])


def fig_flip():
    data = flip_data()
    fig, (a, b) = plt.subplots(1, 2, figsize=(6.6, 2.7))
    Ts = sorted(data)
    summary = []
    for i, T in enumerate(Ts):
        rs = data[T]; col = ORANGES[i]
        L = np.array([r['L'] for r in rs]); tau = np.array([r['tau'] for r in rs]); e = np.array([r['rel_err'] for r in rs])
        a.errorbar(L, tau, yerr=[tau * (1 - np.exp(-e)), tau * (np.exp(e) - 1)], fmt='o', ms=3, color=col, capsize=0, label=f'$T={T:.1f}$')
        fit_rows = [r for r in rs if 2 * beta_sigma(T) * r['L'] >= 1.5]
        if len(fit_rows) >= 3:
            A, alpha, aerr = fit_alpha(fit_rows, T)
            xx = np.linspace(min(r['L'] for r in fit_rows), L.max(), 100)
            a.plot(xx, np.exp(A + alpha * np.log(xx) + 2 * beta_sigma(T) * xx), color=col, lw=0.9, ls='--')
            summary.append((T, alpha, aerr, [r['L'] for r in fit_rows]))
        # local slopes between consecutive sizes
        s = np.diff(np.log(tau)) / np.diff(L); Lm = 0.5 * (L[1:] + L[:-1])
        se = np.sqrt(e[1:] ** 2 + e[:-1] ** 2) / np.diff(L)
        b.errorbar(1 / Lm, s, yerr=se, fmt='o-', ms=3, lw=0.9, color=col, capsize=0)
        b.plot([0], [2 * beta_sigma(T)], marker='*', ms=8, color=col, clip_on=False, zorder=5)
    a.set_yscale('log'); a.set_xlabel(r'$L$'); a.set_ylabel(r'$\tau$ (MCS)')
    a.legend(frameon=False, loc='upper left')
    a.text(0.96, 0.05, '(a)', transform=a.transAxes, ha='right')
    b.set_xlim(0, 0.2); b.set_ylim(0, 1.0)
    b.set_xlabel(r'$1/\bar L$'); b.set_ylabel(r'$\Delta\ln\tau/\Delta L$')
    b.text(0.96, 0.05, '(b)', transform=b.transAxes, ha='right')
    fig.tight_layout(w_pad=1.2)
    fig.savefig('figures/fig3_flip_time.pdf')
    return summary


if __name__ == '__main__':
    which = sys.argv[1:] or ['c', 'u', 'f', 'r', 'tau']
    if 'c' in which: fig_specific_heat()
    if 'u' in which: fig_binder()
    if 'f' in which: fig_fluct()
    if 'r' in which: fig_relax()
    if 'tau' in which:
        for T, al, ae, Ls in fig_flip():
            print(f'T={T}: alpha = {al:.2f} +- {ae:.2f} from L = {Ls}')
