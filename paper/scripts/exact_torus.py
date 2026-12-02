"""Exact thermodynamics of the zero-field Ising model on an m x n torus.

Kaufman's partition function (Phys. Rev. 76, 1232 (1949)), in the form used by
Ferdinand & Fisher (Phys. Rev. 185, 832 (1969)):

  Z = 1/2 (2 sinh 2K)^(mn/2) [Z1 + Z2 + Z3 + Z4]
  Z1 = prod_{r=0}^{n-1} 2 cosh(m g_{2r+1}/2),   Z2 = same with sinh
  Z3 = prod_{r=0}^{n-1} 2 cosh(m g_{2r}/2),     Z4 = same with sinh
  cosh g_l = cosh 2K cosh 2K* - sinh 2K sinh 2K* cos(pi l / n),  l != 0
  g_0 = 2K + ln tanh K  (signed; equals 2(K - K*), K* the dual coupling, tanh K* = e^{-2K})

K = J/kT. Everything is evaluated in log space; Z4 changes sign at K_c.
Self-test (python3 exact_torus.py) compares with brute-force enumeration.
"""
import numpy as np
from scipy.special import ellipk

KC = 0.5 * np.log(1 + np.sqrt(2))


def log_z(K, m, n):
    """ln Z for the m x n torus (m rows of n spins), J = 1, h = 0."""
    Kd = -0.5 * np.log(np.tanh(K))                       # dual coupling
    l = np.arange(2 * n)
    ch = np.cosh(2 * K) * np.cosh(2 * Kd) - np.sinh(2 * K) * np.sinh(2 * Kd) * np.cos(np.pi * l / n)
    g = np.arccosh(np.maximum(ch, 1.0))
    g[0] = 2 * K + np.log(np.tanh(K))
    odd, even = g[1::2], g[0::2]

    def log_prod_cosh(x):
        a = np.abs(m * x / 2)
        return np.sum(a + np.log1p(np.exp(-2 * a)))       # ln prod 2cosh

    def log_prod_sinh(x):                                 # (sign, ln|prod 2 sinh|)
        a = m * x / 2
        sign = np.prod(np.sign(a))
        aa = np.abs(a)
        return sign, np.sum(aa + np.log(-np.expm1(-2 * aa)))

    terms = [(1.0, log_prod_cosh(odd)), log_prod_sinh(odd), (1.0, log_prod_cosh(even)), log_prod_sinh(even)]
    big = max(t[1] for t in terms)
    s = sum(sg * np.exp(lv - big) for sg, lv in terms)
    return np.log(0.5) + 0.5 * m * n * np.log(2 * np.sinh(2 * K)) + big + np.log(s)


def energy_specific_heat(T, L, h=1e-4):
    """Energy per spin u = -d lnZ/dK / N and specific heat per spin c = K^2 d2 lnZ/dK2 / N (J = 1)."""
    K, N = 1.0 / T, L * L
    f = lambda k: log_z(k, L, L)
    f0, fp, fm = f(K), f(K + h), f(K - h)
    fp2, fm2 = f(K + 2 * h), f(K - 2 * h)
    d1 = (8 * (fp - fm) - (fp2 - fm2)) / (12 * h)
    d2 = (16 * (fp + fm) - (fp2 + fm2) - 30 * f0) / (12 * h * h)
    return -d1 / N, K * K * d2 / N


def onsager_energy(T):
    """Infinite-lattice energy per spin (Onsager 1944), J = 1."""
    K = 1.0 / T
    k = 2 * np.sinh(2 * K) / np.cosh(2 * K) ** 2
    return -1 / np.tanh(2 * K) * (1 + (2 / np.pi) * (2 * np.tanh(2 * K) ** 2 - 1) * ellipk(k * k))


def onsager_specific_heat(T, h=1e-5):
    return (onsager_energy(T + h) - onsager_energy(T - h)) / (2 * h)


def _enumerate(m, n, Ks):
    """Brute-force ln Z on an m x n torus for a list of K."""
    N = m * n
    idx = np.arange(1 << N, dtype=np.int64)
    s = (((idx[:, None] >> np.arange(N)) & 1) * 2 - 1).astype(np.int8)
    bonds = np.zeros(1 << N, dtype=np.int32)
    for y in range(m):
        for x in range(n):
            i, r, d = y * n + x, y * n + (x + 1) % n, ((y + 1) % m) * n + x
            bonds += s[:, i] * s[:, r] + s[:, i] * s[:, d]
    out = []
    for K in Ks:
        a = K * bonds.astype(float)
        out.append(a.max() + np.log(np.exp(a - a.max()).sum()))
    return np.array(out)


if __name__ == '__main__':
    Ks = [0.2, 0.35, KC, 0.5, 0.7, 1.0]
    for (m, n) in [(4, 4), (4, 5), (3, 6)]:
        ex = _enumerate(m, n, Ks)
        ka = np.array([log_z(K, m, n) for K in Ks])
        print(f'{m}x{n} torus: max |lnZ_Kaufman - lnZ_enum| = {np.max(np.abs(ka - ex)):.2e}')
    for T in [1.5, 2.0, 2.5, 3.0]:
        u, c = energy_specific_heat(T, 512)
        print(f'T={T}: L=512 u={u:.8f} c={c:.6f}   infinite lattice u={onsager_energy(T):.8f} c={onsager_specific_heat(T):.6f}')
