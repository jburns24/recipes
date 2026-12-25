# Search at scale

Compares the site's search (`v2`) with experiment 1's model (`v1`), Fuse.js and MiniSearch, on the 28
recipes of the site and on up to 13,305 real titles. The rules are in [PROTOCOL.md](PROTOCOL.md). This
folder has its own packages and is neither part of the app nor an npm workspace.

```sh
task experiment:search-scale                # score everything on the blind sets, writes results.json
task experiment:search-scale -- dev         # the same steps on training titles, reads no blind set
task experiment:search-scale -- tune        # retune the libraries, writes tuned.json (~1 h)
task experiment:search-scale -- cost        # bytes, speed and memory in Chromium, writes cost.json
task experiment:search-scale -- robustness  # hostile queries and titles, writes robustness.json
task experiment:search-scale -- test        # check the word and acceptability rules
```

- The titles are fetched into `.corpus/` and carry no licence. Committed files name them by hash only.
- `contenders.ts` holds the contenders. The retuned ones are written out by hand from `tuned.json`;
  scoring stops if the two disagree.
- `cost` and `robustness` use recombined titles in place of the test half unless run as `cost:real` and
  `robustness:real`. `cost` needs Playwright's Chromium.
