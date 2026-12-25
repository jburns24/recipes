# Experiment 2: a recipe search model that scales

Written and committed before the new model exists. Deviations go in RESULTS.md, not here.

## Why a new design

The first model (`v1`) has one output per recipe. Its size grows with the catalogue, and each new title
needs a retrain and a release. In experiment 1 it also showed recipes for foods the site does not have.
The new model (`v2`) must learn how people shorten and misspell words, not which recipes exist, and apply
that to whatever titles the page has loaded.

## Targets

`v2` is ready when it meets all of these. A miss is reported as a miss.

| #   | Area     | Target                                                                                           |
| --- | -------- | ------------------------------------------------------------------------------------------------ |
| 1   | Accuracy | Site, 28 recipes: clearly better than `v1`, and at least level with every library                |
| 2   | Accuracy | Scale, unseen titles: at least level with the best library at 1,000 and at all test titles       |
| 3   | Size     | At most 2,091 bytes added to the page, gzipped (`v1`), and the same for any catalogue            |
| 4   | Speed    | 13,305 titles in Chromium: query p95 under 16 ms, index build under 150 ms                       |
| 5   | Upkeep   | A new title is searchable at once, with no retrain or release                                    |
| 6   | Safety   | Empty, very long, non-Latin and hostile input neither throws nor stalls (50 ms at 13,305 titles) |

"Clearly better" means the 95% paired bootstrap interval excludes zero. "At least level" means the
interval is not entirely below zero and the point estimate is not lower by more than 2 points.

## Contenders

`v1` (site only; it cannot run on other catalogues), `v2`, and Fuse.js 7.5.0 and MiniSearch 7.3.0, each
with the standard settings and the experiment 1 tuned settings, plus versions retuned on the same training
data as `v2`.

## Data

- **Training and tuning**: `.corpus/train.json` (half of 13,305 real recipe titles), typos generated from
  it, and everything from experiment 1. That includes its blind set, which has now been seen.
- **Scoring only**: `.corpus/test.json` (the other half) and two new blind sets by an agent that sees only
  titles: `blind-site.json` for the 28 recipes and `blind-scale.json` for the test titles. Scored once,
  after all contenders are frozen. Labels are not edited after scoring.
- The 13,305-title catalogue is both halves together. The training half is then only a crowd of
  distractors. A 100,000-title catalogue of recombined words is used for speed only.

## Measures

- **Site**: as in experiment 1. Right means the first result is acceptable or, when no recipe exists,
  nothing is shown. A labelled guess counts as shown.
- **Scale**: each query has an `intent`, the correctly spelled words the person meant. A title is
  acceptable when every intent word starts one of its words. Right at 1 means the first result is
  acceptable; right in 5 means one of the first five is. When no title is acceptable, right means nothing
  is shown. Right at 1 is the primary measure; the exists and absent halves are also reported apart.
- **Also reported**: forgiving labelled guesses; every query kind weighted equally; bytes, raw and
  gzipped; index build, query median and p95, and memory at 28, 1,000, 13,305 and 100,000 titles.
