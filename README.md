# makefun-rubiks-cube-1206

[![make.fun bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/naki0227/makefun-rubiks-cube-1206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/naki0227/makefun-rubiks-cube-1206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for [make.fun](https://make.fun)'s "Build the best Rubik's Cube solver, 6 December 2026" bounty ($150 in USDC). It implements Herbert Kociemba's two-phase algorithm in TypeScript: cubie model, coordinates with pruning tables built at run time, and an iterative-deepening search that keeps improving the best solution until a fixed node budget is spent. It solves each cube on three axes (UD, FB, RL) and keeps the shortest verified solution. The search is bounded by node counts only, never by the wall clock, so two runs write identical bytes.

Run it locally:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

It reads `/input/<id>/cube.txt` (54 facelets, Kociemba order) and writes `/output/<id>/solution.txt` for each of the set's 10 cubes, in the half-turn metric.

Entry for the [make.fun bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206).
