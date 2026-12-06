# Rubik's Cube Solver — make.fun bounty

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/upinhuy/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/upinhuy/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A deterministic two-phase Rubik's Cube solver (Herbert Kociemba's algorithm,
implemented from scratch) for the make.fun bounty
[Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206).

Referral: https://make.fun/r/hv9zk8y5

## How it works

`main.ts` (Node 22, standard library only) reads each scrambled cube from
`/input/<id>/cube.txt` (54-letter Kociemba facelet string) and writes the
shortest solution it can find to `/output/<id>/solution.txt`.

- **Phase 1** drives the cube into the subgroup `<U, D, R2, F2, L2, B2>`
  (all corners and edges oriented, UD-slice edges in the slice), guided by
  three pruning tables (corner twist 2187, edge flip 2048, slice 11880)
  generated at runtime by breadth-first search.
- **Phase 2** solves inside the subgroup with its own pruning tables
  (corner permutation 40320, edge permutation 40320, slice permutation 24).
- The search is iterative deepening on the total move count (half-turn
  metric), shortest first: it tries 17, then 18, 19, 20 and 21 moves before
  falling back to a first-found 22-move solution, so every instance is always
  answered. Each pass runs to a fixed **node budget, never to the clock**, so
  two executions write byte-identical outputs.
- Pruning tables are built deterministically at startup (no clock, no
  randomness, no network, no files outside the repository).

## Why it beats the house baseline

The house baseline (`two-phase 1.0.0`) stops at the first solution of at most
22 moves. This solver keeps searching for shorter solutions down to 17
moves: on the practice set the baseline scores 585,405 while this solver
scores well above it (see the practice run below), because the checker awards
up to 1,000 points per instance and scales steeply with shorter solutions
(1,000 at or under par, ~903 at par + 1, ~572 at 22 moves).

## Local run

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Practice score

Run against the kit's practice set with the kit's own scorer
(`program/scorer/score.ts`): see `PRACTICE.md` for the exact command and
result.
