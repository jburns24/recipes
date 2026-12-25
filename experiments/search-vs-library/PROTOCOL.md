# Experiment: tiny hand-rolled model vs library fuzzy search

Written and committed before any contender was scored on the blind set. Deviations go in RESULTS.md,
not here.

## Question

For finding one of this site's 28 recipes by name, is the 596-byte linear model written by an LLM
better than an off-the-shelf fuzzy search library, and at what cost?

## Contenders

| Id             | What                                                                                     |
| -------------- | ---------------------------------------------------------------------------------------- |
| `model`        | The shipped model, frozen at commit `1174288`. No retraining or threshold changes.       |
| `prefix`       | Control: every query word must start some title word. A few lines, no fuzziness.         |
| `fuse-default` | Fuse.js 7.5.0 on titles, default options.                                                |
| `fuse-tuned`   | Fuse.js, options and query handling picked by grid search on the tuning set.             |
| `mini-default` | MiniSearch 7.3.0 on titles, with its README's search options `prefix: true, fuzzy: 0.2`. |
| `mini-tuned`   | MiniSearch, options and query handling picked by grid search on the tuning set.          |

Everyone gets the same raw query and returns an ordered list of recipes. Tuned libraries may use the
model's `tokenize` for clean-up, may cap results by score, and may retry more loosely when nothing
matches, as the model does. Tuning maximises mean best-match accuracy over the tuning kinds (each kind
weighted equally), then mean exact-list accuracy, then the simpler configuration.

## Query sets

1. **Tuning set**: the kinds in `web/scripts/search/cases.ts` without a `*`. The model was trained on
   these, so they are only used to tune the libraries. Scores on them are reported as "home turf".
2. **Held-out synthetic**: `typo*` and `other*`. Unseen by the model and by library tuning, but from
   the generator the model was designed around.
3. **Blind set** (`blind.json`): written and labelled by a separate agent that saw only the titles. It
   did not see the model, the libraries, the generator or any result. Scored once, after every
   contender is frozen. Labels are not edited after scoring.

Known bias: on synthetic sets the right answer is defined by the same rule as `prefix`, so `prefix` is
perfect on real title words by construction.

## Measures

- **Primary**: share of blind queries with the right best match. For a query whose recipe does not
  exist, right means nothing is shown. A "closest match" guess counts as shown.
- Secondary: the same per query kind; exact-list accuracy; the split between recipes that exist
  (found) and that do not (correctly empty).
- Cost: minified and gzipped bytes added to the page, counting code, glue and data (the model's
  weights, bitmap and paths; libraries index titles the API already returns); set-up time and
  per-query latency in Chromium; retraining time for the model.
- Upkeep: can a recipe added after the build be found without a retrain and release? Tested by adding
  recipes to each contender's list.

## Decision rule

`model` against each other contender on the primary measure, paired by query: difference with a 95%
bootstrap interval (10,000 resamples, fixed seed) and exact McNemar p-value. Call a winner only when
the interval excludes zero; otherwise report "no clear difference". Several comparisons are made, so
p-values are descriptive.
