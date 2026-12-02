/* Wolff single-cluster Monte Carlo for the 2D Ising model on an L x L torus (J = 1, h = 0).
 * Used only for equilibrium moments near T_c (Binder cumulant figure); cluster dynamics is
 * not the physical single-spin-flip dynamics of the simulator.
 *
 * Usage: wolff L T n_equil n_meas n_bins seed
 * Output (one line): L T <e> err <|m|> err <m^2> err <m^4> err U4 err
 *   U4 = 1 - <m^4>/(3<m^2>^2); errors from n_bins bins (jackknife for U4).
 * Measurements are taken after every cluster update.
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <math.h>

static uint64_t s[2];
static inline uint64_t rotl(uint64_t x, int k) { return (x << k) | (x >> (64 - k)); }
static inline uint64_t next(void) {            /* xoroshiro128+ */
  uint64_t s0 = s[0], s1 = s[1], r = s0 + s1;
  s1 ^= s0; s[0] = rotl(s0, 24) ^ s1 ^ (s1 << 16); s[1] = rotl(s1, 37);
  return r;
}
static inline double unif(void) { return (next() >> 11) * 0x1.0p-53; }

int main(int argc, char **argv) {
  if (argc < 7) { fprintf(stderr, "usage: wolff L T n_equil n_meas n_bins seed\n"); return 1; }
  int L = atoi(argv[1]); double T = atof(argv[2]);
  long neq = atol(argv[3]), nme = atol(argv[4]); int nb = atoi(argv[5]);
  uint64_t seed = strtoull(argv[6], 0, 10);
  s[0] = seed * 0x9E3779B97F4A7C15ULL + 1; s[1] = (seed ^ 0xD1B54A32D192ED03ULL) * 0xBF58476D1CE4E5B9ULL + 7;
  for (int i = 0; i < 20; i++) next();
  int N = L * L;
  signed char *sp = malloc(N); int *stack = malloc(sizeof(int) * N);
  for (int i = 0; i < N; i++) sp[i] = 1;
  double padd = 1.0 - exp(-2.0 / T);
  long M = N;
  double *be = calloc(nb, sizeof(double)), *bm = calloc(nb, sizeof(double)),
         *b2 = calloc(nb, sizeof(double)), *b4 = calloc(nb, sizeof(double));
  long per = nme / nb;
  for (long it = 0; it < neq + per * nb; it++) {
    int i0 = next() % N, sgn = sp[i0], top = 0;
    stack[top++] = i0; sp[i0] = -sgn; M -= 2 * sgn;
    while (top) {
      int i = stack[--top], x = i % L, y = i / L;
      int nbr[4] = { y * L + (x + 1) % L, y * L + (x + L - 1) % L, ((y + 1) % L) * L + x, ((y + L - 1) % L) * L + x };
      for (int k = 0; k < 4; k++) {
        int j = nbr[k];
        if (sp[j] == sgn && unif() < padd) { sp[j] = -sgn; M -= 2 * sgn; stack[top++] = j; }
      }
    }
    if (it >= neq) {
      long b = (it - neq) / per;
      long bonds = 0;
      for (int y = 0; y < L; y++) for (int x = 0; x < L; x++) {
        int i = y * L + x;
        bonds += sp[i] * (sp[y * L + (x + 1) % L] + sp[((y + 1) % L) * L + x]);
      }
      double m = (double)M / N, m2 = m * m;
      be[b] += -(double)bonds / N; bm[b] += fabs(m); b2[b] += m2; b4[b] += m2 * m2;
    }
  }
  double te = 0, tm = 0, t2 = 0, t4 = 0;
  for (int b = 0; b < nb; b++) { be[b] /= per; bm[b] /= per; b2[b] /= per; b4[b] /= per; te += be[b]; tm += bm[b]; t2 += b2[b]; t4 += b4[b]; }
  double ae = te / nb, am = tm / nb, a2 = t2 / nb, a4 = t4 / nb, U = 1 - a4 / (3 * a2 * a2);
  double ve = 0, vm = 0, v2 = 0, v4 = 0, vU = 0;
  for (int b = 0; b < nb; b++) {
    ve += (be[b] - ae) * (be[b] - ae); vm += (bm[b] - am) * (bm[b] - am);
    v2 += (b2[b] - a2) * (b2[b] - a2); v4 += (b4[b] - a4) * (b4[b] - a4);
    double j2 = (t2 - b2[b]) / (nb - 1), j4 = (t4 - b4[b]) / (nb - 1), Uj = 1 - j4 / (3 * j2 * j2);
    vU += (Uj - U) * (Uj - U);
  }
  double f = 1.0 / ((double)nb * (nb - 1));
  printf("%d %.6f %.8f %.8f %.8f %.8f %.8f %.8f %.8f %.8f %.8f %.8f\n", L, T, ae, sqrt(ve * f), am, sqrt(vm * f),
         a2, sqrt(v2 * f), a4, sqrt(v4 * f), U, sqrt(vU * (nb - 1.0) / nb));
  return 0;
}
