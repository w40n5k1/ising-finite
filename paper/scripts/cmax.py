"""Specific-heat maximum of the L x L torus from the exact solution: height and position vs L."""
import numpy as np, json, sys
from scipy.optimize import minimize_scalar
from exact_torus import energy_specific_heat, onsager_specific_heat, KC
TC = 1 / KC
A0 = (2 / np.pi) * (2 * KC) ** 2
rows = []
for L in [4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024]:
    r = minimize_scalar(lambda T: -energy_specific_heat(T, L)[1], bounds=(TC - 1.5 / L, TC + 1.5 / L), method='bounded',
                        options={'xatol': 1e-10})
    Tm, cm = r.x, -r.fun
    cTc = energy_specific_heat(TC, L)[1]
    rows.append(dict(L=L, Tmax=Tm, cmax=cm, c_at_Tc=cTc, shift=(Tm - TC) / TC))
    print(f"L={L:5d}  Tmax={Tm:.8f}  L*(Tmax-Tc)/Tc={L*(Tm-TC)/TC:.5f}  cmax={cm:.6f}  cmax-A0 lnL={cm-A0*np.log(L):.5f}  c(Tc)-A0 lnL={cTc-A0*np.log(L):.5f}")
json.dump(rows, open('../data/specific_heat_peaks.json', 'w'), indent=1)
print('A0 =', A0)
# infinite lattice: check the coefficient of -ln|t|
for t in [1e-3, 1e-4, 1e-5]:
    c1, c2 = onsager_specific_heat(TC * (1 - t), 1e-9 * TC), onsager_specific_heat(TC * (1 - t / 10), 1e-9 * TC)
    print(f't={t:g}: slope dc/d(-ln t) = {(c2 - c1) / np.log(10):.5f}')
# curves for the figure
curves = {}
for L in [8, 16, 32, 64, 128]:
    Ts = np.linspace(1.9, 2.8, 451)
    curves[L] = [energy_specific_heat(T, L)[1] for T in Ts]
Ts = np.linspace(1.9, 2.8, 451)
inf = [onsager_specific_heat(T, 1e-6) if abs(T - TC) > 1e-4 else np.nan for T in Ts]
json.dump({'T': Ts.tolist(), 'inf': inf, **{str(k): v for k, v in curves.items()}}, open('../data/specific_heat_curves.json', 'w'))
