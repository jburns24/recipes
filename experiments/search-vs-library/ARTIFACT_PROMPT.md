Build a one-page visual story, as an artifact, about a small experiment. Use only the facts below. Don't
invent numbers, quotes or examples, and don't round in a way that changes a ranking.

**Reader:** a developer who is curious about AI-written code and has two minutes. They don't know this
project. After the first screen they should know what was compared, who won, and the catch.

## The story

A family recipe site with 28 recipes needed a fuzzy search box. An LLM (Claude) wrote a tiny neural net
for it: one layer, with every weight stored in 2 bits. Its weights and letter-pair table take 596 bytes.
It was then tested against two off-the-shelf search libraries, Fuse.js 7.5.0 and MiniSearch 7.3.0.

**Headline finding:** the library won. The tiny model found real recipes about as well as the libraries,
but didn't know when to say "we don't have that".

**The catch:** the size of the loss depends on whether a result labelled "Closest match" counts as a
mistake when the recipe doesn't exist.

## Data

**1. Main result.** 200 blind queries. "Right" means the right recipe came first or, if the site has no
such recipe, nothing was shown.

| Contender                           | Right overall | Recipe exists (130 queries) | No such recipe (70 queries) | Page weight, gzipped |
| ----------------------------------- | ------------- | --------------------------- | --------------------------- | -------------------- |
| MiniSearch, tuned                   | 91.0%         | 94.6%                       | 84.3%                       | 6,405 bytes          |
| Fuse.js, tuned                      | 88.5%         | 90.0%                       | 85.7%                       | 9,888 bytes          |
| MiniSearch, README settings         | 87.0%         | 90.8%                       | 80.0%                       | 6,265 bytes          |
| Tiny model                          | 78.5%         | 90.8%                       | 55.7%                       | 2,091 bytes          |
| Fuse.js, default settings           | 66.0%         | 86.2%                       | 28.6%                       | 9,743 bytes          |
| Plain "starts with" match (control) | 63.5%         | 43.8%                       | 100%                        | 284 bytes            |

Model minus each contender, in percentage points, with 95% intervals: MiniSearch tuned -12.5 (-18.5 to
-6.5); Fuse.js tuned -10.0 (-16.5 to -3.5); MiniSearch README -8.5 (-15.0 to -2.0); Fuse.js default +12.5
(6.0 to 19.5); starts-with +15.0 (5.5 to 24.5).

**2. The catch.** The same queries if a labelled guess is forgiven when the recipe doesn't exist: MiniSearch
tuned 96.0%, Fuse.js tuned 93.5%, tiny model 91.0%, MiniSearch README 87.0%. Only tuned MiniSearch is
still clearly ahead of the model. This check was made after seeing the results, so say so. Of the model's
31 mistakes on missing foods, 25 were labelled as guesses. The libraries with standard settings have no
such label.

**3. Things the model got wrong.** Typed, then what it showed:

- "cheesecake" → Beer Cheese Dip (not labelled as a guess)
- "bagels" → Maple Bacon Brussels Sprouts (not labelled as a guess)
- "ramen" → The Gaither Family Log (labelled as a guess)
- "sushi" → Authentic Tom Kha Gai (labelled as a guess)
- "neatloaf" → Lemon Garlic Butter Chicken and Green Beans Skillet, when Sym's Meatloaf was wanted

**4. Things the model got right and both tuned libraries got wrong.**

- "playdough" → Play Dough. Both tuned libraries showed nothing.
- "fried rice" → correctly nothing. Both guessed Rice and Meat Casserole.
- "pumpkin pie" → correctly nothing. Both guessed No-Bake Chocolate Truffle Pie.

**5. Cost of ownership.**

- 596 bytes is only the weights and letter-pair table. With its code and recipe list, the model adds 2,091
  bytes gzipped: about a third of MiniSearch and a fifth of Fuse.js.
- Speed doesn't decide it. Median time per query in Chromium: model 5.5 µs, MiniSearch README 5.2 µs,
  Fuse.js default 58 µs. Nobody would notice the difference.
- Five made-up recipes were added without a rebuild. The model found 0 of 5; every other contender found
  5 of 5. Retraining takes about 68 seconds, followed by a new release.

**6. How it was run.** The plan was written down first. One AI agent wrote the 200 queries from the recipe
titles alone. A second built and tuned the contenders and was told not to look at those queries. The
contenders were frozen, then scored once. A third agent rechecked the results with its own code.

**7. Limits, to state on the page.** 28 recipes on one site. The queries were invented by an AI, not taken
from real searches. The mix of 130 existing and 70 missing recipes was arbitrary. 82 of the 200 queries
also appeared in the data used to train the model and tune the libraries; on the other 118 the model
scored 72.0% and tuned MiniSearch 85.6%.

## The takeaway to land

For this site, MiniSearch is the better default: more accurate, no retraining, and about 4 KB more to
download. The tiny model makes sense only if those 4 KB matter and the list rarely changes. The control is
worth a mention too: without testing foods that don't exist, the model and MiniSearch's README settings
would have tied at 90.8%.

## What to make

- Open with the finding in one plain sentence and the main result beside it. No separate title screen.
- Make "recipe exists" against "no such recipe" the centrepiece chart, since that is where the story is.
  Label values directly, and make the tiny model easy to pick out in every chart by the same colour.
- Let the reader switch the main result between "a labelled guess is a mistake" and "a labelled guess is
  forgiven". The second view has data for four contenders only; leave the other two out and say so.
- Show the mistakes as small search boxes with the typed query and the result, using the examples above.
  Don't build a working search: the page doesn't have the code for it.
- Show accuracy against page weight in one simple view.
- Put the method and limits in a short section near the end, visible without a click.
- The look should suit a kitchen notebook rather than a tech dashboard, but keep it restrained and easy to
  read. It must work on a phone, in light and dark mode, with a keyboard, and without relying on colour
  alone.
- Write plainly and briefly, in sentence case. Be fair to both sides: no hype about the model, no mockery
  of it. Use the contender names exactly as in the first table.
