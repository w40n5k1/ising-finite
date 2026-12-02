#!/bin/sh
# Binder cumulant near T_c with the Wolff code; writes data/binder.txt
gcc -O2 -o /tmp/wolff scripts/wolff.c -lm
echo "# L T e e_err absm absm_err m2 m2_err m4 m4_err U4 U4_err   (Wolff, 2e4 equil, 4e5 meas, 40 bins)" > data/binder.txt
for L in 8 16 32 64 128; do
  for T in 2.20 2.21 2.22 2.23 2.24 2.25 2.26 2.27 2.28 2.29 2.30 2.31 2.32 2.33 2.34; do
    /tmp/wolff $L $T 20000 400000 40 $(( L * 1000 + ${T#2.} )) >> data/binder.txt
  done
done
