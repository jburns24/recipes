<script lang="ts">
  import IndexTree from './IndexTree.svelte';
  import { createSearch, isSearchable } from '../lib/search/model';
  import { navigate } from '../lib/router.svelte';
  import type { RecipeDto } from '../lib/types';

  let { recipes }: { recipes: RecipeDto[] } = $props();

  // Rebuilt when the recipes change, not on every key.
  // Recipes without tags are at least found by their folders.
  const search = $derived(
    createSearch(
      recipes.map((r) => r.title),
      undefined,
      recipes.map((r) => (r.tags?.length ? r.tags : r.category)),
    ),
  );
  let query = $state('');

  const active = $derived(isSearchable(query));
  const result = $derived(active ? search(query) : { hits: [], guess: false });
  const best = $derived(recipes[result.hits[0] ?? -1]);
  // Filter the API's list instead of using the ranked one, so the tree keeps its usual order.
  const matches = $derived(new Set(result.hits));
  const shown = $derived(active ? recipes.filter((_, i) => matches.has(i)) : recipes);

  function openBest(event: SubmitEvent) {
    event.preventDefault();
    if (best) navigate(`/routes/${best.path}`);
  }
</script>

<form class="recipe-search" role="search" data-testid="recipe-search" onsubmit={openBest}>
  <input
    type="search"
    class="form-control"
    placeholder="Search recipes, or try soup or Thai"
    aria-label="Search recipes"
    autocomplete="off"
    spellcheck="false"
    data-testid="search-input"
    bind:value={query}
  />
  <p class="recipe-search-status" aria-live="polite" data-testid="search-status">
    {#if best}
      {result.guess ? 'Closest match:' : 'Best match:'}
      <a href={`/routes/${best.path}`} data-testid="search-best">{best.title}</a>
      {#if shown.length > 1}(+{shown.length - 1} more){/if}
    {:else if active}
      No recipes match “{query.trim()}”
    {/if}
  </p>
</form>
{#if shown.length || !active}
  <IndexTree recipes={shown} />
{/if}
