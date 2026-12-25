# Search model vs library

Compares the site's hand-rolled search model with Fuse.js and MiniSearch. The rules are in
[PROTOCOL.md](PROTOCOL.md). This folder has its own packages (installed on first run), and is neither
part of the app nor an npm workspace.

```sh
task experiment:search               # score all contenders, writes results.json
task experiment:search -- cost       # bytes, speed in Chromium, retraining time, writes cost.json (~2 min)
task experiment:search -- tune       # grid search for the tuned libraries, writes tuned.json (~2.5 min)
task experiment:search -- test       # check the statistics on hand-computed cases
task experiment:search -- typecheck
```

- `contenders.ts` holds the six contenders. The tuned ones are written out by hand from `tuned.json`;
  scoring stops with an error if the two disagree, or if the model differs from its own evaluator (`frozen/scripts/search/evaluate.ts`).
- The blind set is read from `blind.json` when it exists, only by `run.ts`.
- `cost` needs Playwright's Chromium (`npx playwright install chromium`). It retrains a copy of the
  model, never the committed one.
- `frozen/` is the model, its trainer and its test cases as they were in `web/` for this experiment, so
  later changes to the app do not alter these results.
