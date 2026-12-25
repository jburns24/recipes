---
name: refresh-recipe-search
description: Check or retrain the in-browser recipe search. Use when search misses a recipe or shows a wrong one, after changing how search matches words, or when asked to refresh, redo or retrain the search index or model.
---

# Recipe search

Adding, renaming or removing recipes needs nothing: the page indexes the titles and tags it loads. If a
new recipe is not found, check that `GET /api/recipes` returns it, with `tags`, before looking at the
search. If a recipe is missing for a kind of dish ("soup") or shows up wrongly, fix its tags in
`data/tags.json` and run `task seed` and `task tags:supabase`; that needs no retraining.

`web/src/lib/search/weights.json` holds what is learned: how costly each kind of misspelling is, and
how costly a match may be. Retrain only after changing `web/src/lib/search/model.ts` or the training
queries in `web/scripts/search/` (`cases.ts`, `typos.ts`, `catalogues.ts`).

1. Run `task search:validate` and keep the table for comparison.
2. Run `task search:train` in the background; it takes about 15 minutes on 4 cores. It always starts from
   `START` in `train.ts` with a fixed seed, so the same code gives the same weights. Without the
   `task` CLI, run the commands under `search:*` in `Taskfile.yml`.
3. Compare the tables. Keep the new weights only if "RECIPE EXISTS", "NO SUCH RECIPE" and "SEARCH
   HABITS" (`habits.ts`: extra words, fillers and misspelled titles, not trained on) are no worse for
   any size. "word", "half word", "words", "tag" and "tags and words" must stay at 100%.
4. Run `task lint` and `task test:unit`, and report both tables.

To fix one bad query, add its kind of mistake to the training queries. Never edit `weights.json` by
hand, tune to `experiments/search-at-scale` blind sets, or commit titles from
`experiments/search-at-scale/.corpus/`: they have no licence.
