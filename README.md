# Rubik's Cube solver

A Rubik's Cube solver for make.fun's `rubiks-cube-solver-01-run-20261206` bounty
($150 in USDC): Herbert Kociemba's two-phase algorithm, run from three
whole-cube frames (UD, FB, RL), budgeted by search nodes only so two runs
agree byte for byte.

## Run

```sh
node main.ts
```

It reads `/input/<id>/cube.txt` (one 54-letter facelet string per instance)
and writes `/output/<id>/solution.txt` (moves in the half-turn metric).
Locally, point it at a set with `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR`:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## How it works

- Phase 1 reaches the subgroup `<U, D, R2, F2, L2, B2>` (edges and corners
  oriented, the four middle-slice edges in the slice); phase 2 solves inside
  it. Both phases are iterative deepening (IDA*) over pruning tables built at
  run time from the cube's coordinates — no tables are shipped.
- A cheap first solution (at most 22 moves) is secured first, then each cube
  is re-solved from three rotated frames (10M search nodes each) and the
  shortest solution that replays to a solved cube wins.
- Deterministic: the search counts nodes, never the wall clock, and reads no
  randomness, clock, network or environment beyond the input/output mounts.

## Score

Practice set (kit): **692,470 / 1,000,000** (mean 19.2 moves; house baseline
two-phase 1.0.0 scores 585,405). All 10 instances answered.
