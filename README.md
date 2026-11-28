[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Lyy-go/diff-speed-fast/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Lyy-go/diff-speed-fast/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

# makefun-diff, faster

A faster drop-in for make.fun's own `makefun-diff` 1.0.0 (MIT), for the
[Diff two texts faster](https://make.fun/bounty/diff-speed-01-run-20261126)
bounty. `solve.js` exports `run(input)`, which returns exactly the patch
`makefun-diff` 1.0.0 returns for `{ old, new }` — same line splitting, same
common prefix/suffix trim, same greedy Myers search (furthest on each
diagonal, deletion on a tie, no edge pruning, first path to reach both ends),
same hunking and header — but runs it on interned line ids with typed arrays
instead of a linked list of path objects.

`main.ts` is the house baseline's driver unchanged: it reads every case from
`/input/cases.json`, answers each with `run`, and writes `/output/answers.json`.

Locally, on the kit's practice set (4 cases, 21k–31k lines each), this runs
in ~0.59 s of CPU time net of the null-entry control, against ~1.67 s for the
house baseline — about 2.8x faster — with byte-identical answers.
