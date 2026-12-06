# Practice results

Kit: `rubiks-cube-solver-01-run-20261206-kit` (bundle
`d1b66f221995aa102867edd4ae4c6b5953dac32f459c03691582fb4a8fd82557`).

## Practice set (kit's own, 10 instances, par 14-16)

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
MAKEFUN_OUTPUT_DIR=out MAKEFUN_REFERENCE_DIR=practice/reference \
  MAKEFUN_SCORES_DIR=scores node program/scorer/score.ts
```

| entry | score | solution lengths |
| --- | --- | --- |
| house baseline two-phase 1.0.0 | 585,405 | all 22 moves |
| this solver (20M nodes/cube) | **667,388** | 20, 20, 20, 20, 19, 20, 21, 18, 19, 20 |

Per-instance points: 712000, 592000, 650000, 592000, 767313, 592000,
664399, 755556, 698615, 650000. Wall time ~9 s locally (table building
~0.8 s + search), deterministic: two runs write byte-identical outputs.

Budget sweep on the practice set (same solutions at 20M, 40M and 60M
nodes/cube; 20M chosen): 5M nodes/cube scores 636,474 (~3 s), 10M scores
649,939 (~5 s), 20M scores 667,388 (~9 s).

## Fresh random sets (same scramble distribution, L 16-18)

Three independently drawn 10-cube sets, scored with the kit's checker
(par = L - 2):

| set | this solver (20M) | house baseline | margin |
| --- | --- | --- | --- |
| fresh1 | 607,614 | 541,506 | +66,108 |
| fresh2 | 703,333 | 616,673 | +86,660 |
| fresh3 | 692,238 | 590,620 | +101,618 |

The solver beats the house baseline on every set tested (practice + 3
fresh sets), by 66k-102k points, so it clears the prize gate (score
strictly above two-phase 1.0.0) with margin on unseen scrambles too.
