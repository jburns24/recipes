# Results: tiny hand-rolled model vs library fuzzy search

Run on 2026-12-25 against the 28 recipes in snapshot `2026-12-25-ceb039b9`. Plan: `PROTOCOL.md`. Raw
numbers: `results.json`, `cost.json`, `tuned.json`.

## Answer

By the rule set in advance, a library wins. Tuned MiniSearch put the right recipe first (or correctly
showed nothing) on 91.0% of 200 blind queries, against 78.5% for the model. MiniSearch with only its
README options reached 87.0%.

The model finds recipes that exist about as well as the libraries. It loses on foods the site does not
have, where it often shows a recipe anyway. Its clear win is size: 2.1 KB gzipped against 6.3 KB for
MiniSearch and 9.7 KB for Fuse.js.

## Blind set (200 queries)

| Contender      | Best match | Recipe exists (130) | No such recipe (70) | Exact list | Model minus this, points (95% interval) | McNemar p | Result       |
| -------------- | ---------- | ------------------- | ------------------- | ---------- | --------------------------------------- | --------- | ------------ |
| `mini-tuned`   | 91.0%      | 94.6%               | 84.3%               | 88.0%      | -12.5 (-18.5 to -6.5)                   | 0.00007   | library wins |
| `fuse-tuned`   | 88.5%      | 90.0%               | 85.7%               | 87.5%      | -10.0 (-16.5 to -3.5)                   | 0.0045    | library wins |
| `mini-default` | 87.0%      | 90.8%               | 80.0%               | 72.0%      | -8.5 (-15.0 to -2.0)                    | 0.016     | library wins |
| `model`        | 78.5%      | 90.8%               | 55.7%               | 75.0%      |                                         |           |              |
| `fuse-default` | 66.0%      | 86.2%               | 28.6%               | 23.5%      | +12.5 (6.0 to 19.5)                     | 0.00062   | model wins   |
| `prefix`       | 63.5%      | 43.8%               | 100%                | 63.0%      | +15.0 (5.5 to 24.5)                     | 0.0023    | model wins   |

## Cost and upkeep

| Contender      | Added to page, gzipped | Median query in Chromium | New recipes found without a rebuild |
| -------------- | ---------------------- | ------------------------ | ----------------------------------- |
| `prefix`       | 284 B                  | 1.1 µs                   | 5 of 5                              |
| `model`        | 2,091 B                | 5.5 µs                   | 0 of 5                              |
| `mini-default` | 6,265 B                | 5.2 µs                   | 5 of 5                              |
| `mini-tuned`   | 6,405 B                | 5.4 µs                   | 5 of 5                              |
| `fuse-default` | 9,743 B                | 58 µs                    | 5 of 5                              |
| `fuse-tuned`   | 9,888 B                | 54 µs                    | 5 of 5                              |

The model's often-quoted 596 bytes are its weights and letter-pair bitmap only. Retraining takes about
68 seconds on 4 cores, then needs a release.

## How firm this is

An independent agent recomputed the blind results with its own code and reproduced tuning, training and
bundle sizes. It found no leakage in the code. Its checks below were made after seeing the results.

- **The gap depends on how a labelled guess is scored.** The protocol counts any shown recipe as wrong
  when none exists. The page labels low-confidence results "Closest match", and 25 of the model's 31
  errors on missing foods carry that label. Forgiving labelled guesses for everyone gives: `mini-tuned`
  96.0%, `fuse-tuned` 93.5%, `model` 91.0%, `mini-default` 87.0%. Only `mini-tuned` stays clearly ahead.
- **Weighting matters.** With each query kind counted equally, the order holds but the model is no
  longer clearly different from the three leading library setups.
- **Label disputes do not matter.** Dropping 10 debatable queries, or all 10 `absent-mixed` ones, leaves
  every conclusion in place.
- **Tuning was uneven.** The libraries were tuned on the scoring metric; the model's guess cut-off was a
  fixed constant. Tuning it the same way would give 83.0%, still behind.
- **Training overlap.** 82 of the 200 blind queries also occur in the training and tuning set. On the
  other 118 the model scores 72.0%, `mini-default` 82.2%, `fuse-tuned` 83.1% and `mini-tuned` 85.6%.

## Limits

- 28 recipes, one site, and 200 queries invented by one AI agent rather than taken from search logs. The
  65/35 split between recipes that exist and do not is arbitrary.
- The blind author was told to read only the titles, and the agent that tuned the libraries was told not
  to look at the blind set. The orchestrating agent checked the labels before scoring and changed none.
  Git shows the order of commits but cannot prove any of this.
- The auditor did not rerun the timings or the upkeep test.

## Deviations and additions to the protocol

- Added before scoring: the split by training overlap.
- Added diagnostic row: `model-no-guess`, the model with its guesses hidden (81.0%).
- `prefix` is not perfect on real title words for best match, as the protocol implied, because it lists
  recipes in site order.
- One tuning query, "no", is below the three-letter minimum, so every contender misses it.
