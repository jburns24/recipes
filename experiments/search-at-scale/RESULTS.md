# Results: a recipe search that scales

Run on 2026-12-25. Plan: `PROTOCOL.md`. Raw numbers: `results.json` (the one blind run, commit `ee3d918`),
`results-after-fixes.json`, `cost.json` and `robustness.json`.

## Answer

All six targets were met. On the site's 28 recipes the new search is clearly more accurate than the old
model and both libraries. On 1,000 titles and more it is level with the best MiniSearch setup and clearly
ahead of every Fuse.js setup. Against that MiniSearch setup its advantages at scale are size, set-up time
and memory, not accuracy.

It is no longer a neural net. It is an edit distance with 20 learned costs for the ways people misspell
and shorten words. It holds no recipe names, so its size is fixed and new recipes need no retraining.

## Targets

| #   | Target                                               | Result                                              | Met |
| --- | ---------------------------------------------------- | --------------------------------------------------- | --- |
| 1   | Site: clearly better than `v1`, level with libraries | 97.5% against 79.5%; clearly ahead of every library | Yes |
| 2   | Scale: level with the best library                   | -0.3 points at 1,000 titles, +0.7 at 6,690          | Yes |
| 3   | At most 2,091 bytes gzipped                          | 1,776; 2,012 after the fixes below                  | Yes |
| 4   | 13,305 titles: p95 under 16 ms, build under 150 ms   | 2.0 ms and 35 ms                                    | Yes |
| 5   | New titles searchable at once                        | The index is built from the titles the API returns  | Yes |
| 6   | Hostile input: no throw, under 50 ms                 | 0 problems in 40 checks, slowest 11 ms              | Yes |

## Blind accuracy, right first result

| Contender           | Site, 28 | 1,000 | 6,690 | 13,305 |
| ------------------- | -------- | ----- | ----- | ------ |
| `v2`                | 97.5%    | 98.7% | 97.3% | 97.3%  |
| MiniSearch, retuned | 94.5%    | 99.0% | 96.7% | 96.7%  |
| Fuse.js, retuned    | 91.0%    | 95.7% | 93.3% | 93.3%  |
| `v1`                | 79.5%    | -     | -     | -      |

`v2` minus retuned MiniSearch, in points with 95% intervals: +3.0 (1.0 to 5.5) on the site, -0.3 (-1.7 to
1.0) at 1,000 and +0.7 (-1.7 to 3.0) at 6,690 and 13,305. On the 115 site queries not seen in development
`v2` scores 95.7% and retuned MiniSearch 90.4%. At scale MiniSearch is better with two typos, `v2` with
foods that are not in the catalogue.

## Cost at 13,305 titles, in Chromium

| Contender           | Gzipped | Index build | Query p95 | Index memory |
| ------------------- | ------- | ----------- | --------- | ------------ |
| `v2`                | 2,012 B | 35 ms       | 2.0 ms    | 2.3 MB       |
| MiniSearch, retuned | 6,714 B | 604 ms      | 2.3 ms    | 56 MB        |
| Fuse.js, retuned    | 9,977 B | 63 ms       | 71 ms     | 11 MB        |

At 100,000 titles `v2` builds in 167 ms and answers in 3.7 ms at p95. MiniSearch was retuned for accuracy
alone; lighter setups build faster and score lower.

## Found by the audit, then fixed

An independent agent recomputed the scores with its own code (no differences), tried to break the search
and measured the whole page. These were fixed after the blind run:

- Two categories with the same subfolder name left the index on "Loading…". This bug was older.
- The page drew every line of the index. At 13,305 recipes p95 from key press to paint fell from 322 to 20 ms,
  and from 664 to 88 ms on a CPU slowed four times.
- Words such as "recipe" and "easy" emptied the results. A misspelled title hid correctly spelled ones.
  Half-typed "with" and "and" dropped the wanted title.

The same queries were then scored again as a regression check, not as new evidence: 98.0% on the site and
98.7%, 97.3% and 97.3% at scale.

## Limits

- An AI agent wrote the queries. They are not from real searches. The three large catalogues share the same
  300 queries, so they are not three separate confirmations.
- "Right" at scale means any title with the words the person meant. The order among those is barely tested.
- Ordinary English words can still match: 3.5% of unrelated words showed a recipe on the site and 8.3% at
  13,305 titles (measured before the fixes). "Easy" plus a food that is missing now behaves like the food
  alone, wrong matches included.
- The rules added in the fixes, such as the list of everyday words, were set by hand, not learned.
- Chinese, Japanese and Thai match only from the start of a run of text, and need three characters.
- `GET /api/recipes` sends full recipes: about 19 MB (2.3 MB gzipped) at 13,305. A list of titles and paths is
  the next step for catalogues that large.
- At 13,305 recipes on a slowed CPU, the first search takes up to about 270 ms because it builds the index.
- Long indexes load as the reader scrolls, so the browser's find-in-page covers only what is loaded. This
  starts above 300 lines.
- Timings are from headless Chromium in a container. No phone, Safari or Firefox was tested.
- Git shows the order of commits, but cannot prove when the blind queries were written.
