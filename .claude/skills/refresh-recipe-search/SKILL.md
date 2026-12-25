---
name: refresh-recipe-search
description: Retrain the tiny in-browser recipe search model against the recipes currently in Supabase. Use after recipes are added, renamed or removed, when search does not find a new recipe, or when asked to refresh, redo or retrain the search index or model.
---

# Refresh the recipe search model

The model only knows the recipe names in its snapshot. A recipe added later shows in the tree but
cannot be found by search until this is done.

1. See what the current model covers: `id`, `takenAt` and `source` in
   `web/scripts/search/snapshot.json`.
2. Check that `SUPABASE_URL` and `SUPABASE_ANON_KEY` (publishable key; `SUPABASE_SERVICE_ROLE_KEY`
   also works) are set. Check names only, never print values. If the project's host is blocked,
   ask the user to allow it. Do not fall back to `STORE=file` without asking: `data/recipes.json`
   is only the original seed and misses uploaded recipes.
3. Run `task search:refresh`. It takes a new dated snapshot and lists names added (`+`) and
   removed (`-`), trains, then validates. Training can take several minutes, so run it in the
   background. Without the `task` CLI, run the commands under `search:*` in `Taskfile.yml`.
4. Every "first word", "any word" and "two words" query must be 100%. Never loosen `REQUIRED` in
   `web/scripts/search/cases.ts` or edit `model.json` by hand to pass.
5. Run `task lint` and `task test:unit`. Commit `snapshot.json` and `model.json` together; a unit
   test fails if they do not match.
6. Report the snapshot id, names added and removed, size in bytes, and the validation table.
   Rows ending in `*` were never seen in training: they are the honest typo and "no such recipe"
   numbers.
