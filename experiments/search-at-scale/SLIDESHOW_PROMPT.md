Build a slideshow, as a Claude artifact, about two experiments that led to a tiny recipe search engine.
Use a slide deck artifact if you can make one. Use only the facts below: don't invent numbers, quotes,
examples or reasons, and don't round in a way that changes a ranking.

**Audience:** software engineers and technical leads who don't know the project. The deck is presented in
about 10 minutes and must also make sense when read alone. By the end they should know what was tried, what
won, how it works, how it measures up, and what isn't proven.

**The point of the deck:** an AI-written search model first lost to an off-the-shelf library. Changing what
it learned, from "which recipes exist" to "how people misspell words", made it more accurate than the
libraries on the real site, level with the best one at 13,305 titles, and smaller than all of them.

## Slides

About 10, in this order. Each title states that slide's finding as a short sentence.

1. **Opening.** The point of the deck in one sentence, with three figures: 97.5% right on the site's
   recipes, 2,012 bytes, and 2.0 ms for a slow query at 13,305 titles.
2. **The problem.** A family recipe site with 28 recipes needed a search box that forgives typos. The app
   is small on purpose: it is a test bed for ideas that should hold at a much larger scale.
3. **Experiment 1: the library won.** Data A.
4. **Why the first model could not scale.** Data B.
5. **The new idea.** Learn the mistakes, not the recipes. Data C, first part.
6. **Architecture.** A diagram of the path from titles and typed text to results. Data C.
7. **Experiment 2: accuracy.** Data D. The main chart of the deck.
8. **Size, speed and memory.** Data E.
9. **What testing caught.** Data F.
10. **Limits and next steps.** Data G. End on the takeaway below.

## Names

Use these names everywhere: **new search** (the winner), **first model** (the AI-written neural net),
**MiniSearch** 7.3.0 and **Fuse.js** 7.5.0 (JavaScript search libraries). "Tuned" means set up for the 28
recipes in experiment 1. "Retuned" means set up again in experiment 2 on the new search's training data.

"Right" means the first result was a correct one or, when the catalogue has no such recipe, nothing was
shown. "p95" means 95% of queries were at least this fast; explain it once.

## Data A: experiment 1

28 recipes, 200 blind queries: 130 for recipes that exist, 70 for ones that don't.

| Contender                   | Right overall | Recipe exists | No such recipe | Added to page, gzipped |
| --------------------------- | ------------- | ------------- | -------------- | ---------------------- |
| MiniSearch, tuned           | 91.0%         | 94.6%         | 84.3%          | 6,405 bytes            |
| Fuse.js, tuned              | 88.5%         | 90.0%         | 85.7%          | 9,888 bytes            |
| MiniSearch, README settings | 87.0%         | 90.8%         | 80.0%          | 6,265 bytes            |
| First model                 | 78.5%         | 90.8%         | 55.7%          | 2,091 bytes            |
| Fuse.js, default settings   | 66.0%         | 86.2%         | 28.6%          | 9,743 bytes            |

The first model was a one-layer neural net with every weight stored in 2 bits. It found real recipes about
as well as the libraries, but often showed something for food the site doesn't have. Typing "cheesecake"
showed Beer Cheese Dip, and "bagels" showed Maple Bacon Brussels Sprouts.

## Data B: why it could not scale

- It had one output per recipe, so it grew with every recipe.
- New recipes were invisible until it was retrained and released: it found 0 of 5 added recipes, and the
  libraries found 5 of 5. Retraining took about 68 seconds, plus a release.

## Data C: the new search

It is **not a neural net**. It is a weighted edit distance: the cheapest way to turn what was typed into a
word from a title, where each kind of slip has a learned cost. All it learned is 20 small whole numbers. It
holds no recipe names, so its size is fixed and new recipes are searchable as soon as the page loads them.

Some of the learned costs (lower means a more forgivable slip):

| Slip                                                                    | Cost |
| ----------------------------------------------------------------------- | ---- |
| A letter left out                                                       | 12   |
| A letter typed twice                                                    | 17   |
| Two letters swapped                                                     | 18   |
| A close wrong letter: next key, similar sound, or one vowel for another | 20   |
| Any other wrong letter, or an extra letter                              | 31   |

How it runs, all in the browser:

1. When the page has the recipe titles, it splits them into words and builds a sorted list of the different
   words, each with the titles that contain it.
2. Each typed word is compared with that list. Neighbouring words share their first letters, so most of the
   work is reused, and hopeless words are dropped early.
3. The cost is adjusted by context. Correcting costs more if the typed word already exists in a title, and
   less if its letters come in an order no title has. Common words are likelier to be meant.
4. Costs add up across the typed words. It also handles "playdough" for Play Dough and "meat loaf" for
   Meatloaf.
5. Above a cost limit it shows nothing. Results just under the limit are labelled "Closest match" instead of
   "Best match". The rest filter the recipe tree as you type.

How it was trained: hill climbing. Change one or a few costs, keep the change if the score improves, repeat
until nothing helps. It practised on generated typos of 6,615 real recipe titles, using catalogues of
different sizes. Training happens offline; the page only gets the 20 numbers and the code.

## Data D: experiment 2, accuracy

200 new blind queries on the site and 300 on large catalogues. The queries for the large catalogues were
written for 6,690 real titles that were not used in training.

Right overall:

| Contender           | 28 (the site) | 1,000 titles | 6,690 titles | 13,305 titles |
| ------------------- | ------------- | ------------ | ------------ | ------------- |
| New search          | 97.5%         | 98.7%        | 97.3%        | 97.3%         |
| MiniSearch, retuned | 94.5%         | 99.0%        | 96.7%        | 96.7%         |
| Fuse.js, retuned    | 91.0%         | 95.7%        | 93.3%        | 93.3%         |
| MiniSearch, tuned   | 92.0%         | 83.3%        | 80.3%        | 81.7%         |
| First model         | 79.5%         | can't run    | can't run    | can't run     |

New search minus the others, in percentage points, with 95% intervals:

| Compared with       | 28 (the site)        | 1,000 titles       | 6,690 titles       | 13,305 titles      |
| ------------------- | -------------------- | ------------------ | ------------------ | ------------------ |
| First model         | +18.0 (12.5 to 24.0) | -                  | -                  | -                  |
| MiniSearch, retuned | +3.0 (1.0 to 5.5)    | -0.3 (-1.7 to 1.0) | +0.7 (-1.7 to 3.0) | +0.7 (-1.7 to 3.0) |
| Fuse.js, retuned    | +6.5 (3.5 to 10.0)   | +3.0 (1.3 to 5.0)  | +4.0 (2.0 to 6.3)  | +4.0 (2.0 to 6.3)  |

Say this plainly: **on the site the new search is clearly ahead; on the large catalogues it is tied with
retuned MiniSearch**. It is clearly ahead of Fuse.js at every size. At 13,305 titles MiniSearch is better
with two typos (97.5% against 92.5%), and the new search is better with food that isn't there (95.0%
against 86.7%). Both differences come from small groups of 40 and 60 queries.

Also worth showing: the settings tuned for 28 recipes fell from 92.0% to 81.7% at 13,305 titles. A setup
that wins on a small catalogue may not hold on a large one.

## Data E: experiment 2, size, speed and memory

Measured in headless Chromium. All but the size are at 13,305 titles.

| Contender           | Added to page, gzipped | Index build | Median query | p95 query | Index memory |
| ------------------- | ---------------------- | ----------- | ------------ | --------- | ------------ |
| New search          | 2,012 bytes            | 35 ms       | 0.55 ms      | 2.0 ms    | 2.3 MB       |
| MiniSearch, retuned | 6,714 bytes            | 604 ms      | 0.23 ms      | 2.3 ms    | 56 MB        |
| Fuse.js, retuned    | 9,977 bytes            | 63 ms       | 19.6 ms      | 70.7 ms   | 11 MB        |

- MiniSearch was retuned for accuracy alone. With its README settings it builds in 64 ms and uses 4.8 MB,
  but is right only 84.7% of the time at this size. Say this beside the chart, to be fair to it.
- MiniSearch has the fastest median query. Nobody would notice the difference.
- At 100,000 made-up titles the new search builds in 167 ms, answers in 3.7 ms at p95 and uses 14 MB. Its
  accuracy was not measured at that size.
- These times are for the search function alone, not for the page to redraw.

## Data F: how it was tested, and what that caught

- The plan and six targets were written before the new search existed. All six were met: accuracy on the
  site, accuracy at scale, size, speed, new recipes searchable at once, and safe handling of hostile input.
- Different AI agents wrote the queries, built the contenders and checked the results. The contenders were
  frozen first, then scored once. The checker recomputed the scores with its own code and found no
  differences.
- The checker then found faults the scores had missed. Drawing the whole page was far slower than
  searching: at 13,305 recipes, p95 from key press to screen was 322 ms. It is now 20 ms.
- It also found a bug, older than this work, that could leave the page stuck on "Loading…", and everyday
  words such as "easy" in front of a food that emptied the results. Both are fixed.
- The accuracy figures in data D are from before those fixes. Running the same queries again afterwards
  showed no drop. That only shows nothing broke; it is not new evidence. The size and speed of the new
  search are from after the fixes.

## Data G: limits and next steps

- The queries were written by an AI, not taken from real searches.
- The three large catalogues share the same 300 queries, so they are not three separate confirmations.
- The titles are English and the large set comes from one source.
- Some everyday words still match a recipe by mistake: 3.5% of unrelated words on the site and 8.3% at
  13,305 titles, measured before the fixes.
- Not everything is learned: a few rules, such as the list of everyday words, were set by hand.
- No phone, Safari or Firefox was tested.
- Next: the page still downloads every full recipe to build its list, about 2.3 MB gzipped at 13,305
  recipes. Sending only titles and paths would fix that.

**Takeaway to land:** the gain came from learning something that doesn't change when the catalogue does. A
well-tuned library remains a good choice: at scale it is just as accurate, at a higher cost in size, build
time and memory.

## Design

- Give each slide one idea, one main visual and few words. Put the detail in speaker notes if the format
  has them, otherwise in a small caption. Don't paste the tables above onto slides whole.
- Data D is best as lines or grouped bars across the four catalogue sizes. If the axis doesn't start at
  zero, say so on the chart. Show the tie as a tie.
- Give the new search the same colour in every chart, label values directly, and never rely on colour alone.
- In data E, never put different units on one axis. Small separate charts work well.
- Draw the architecture as a simple left-to-right flow that can be read from the back of a room. Follow one
  example through it: "meatlof" finds Sym's Meatloaf. Don't make up a total cost for it.
- Don't build a working search: you don't have its code.
- The look should be warm, like a well-kept kitchen notebook, but restrained and easy to read. Text must be
  readable when projected, and nothing may overflow or overlap.
- Write plainly, in sentence case. No hype, and be fair to the libraries.

Before you finish, look at every slide as it will appear, and check each number against the data above.
