<script lang="ts">
  import IndexTree from './IndexTree.svelte';
  import model from '../lib/search/model.json';
  import {
    createSearch,
    isSearchable,
    searchRecipes,
    type SearchModel,
  } from '../lib/search/model';
  import { navigate } from '../lib/router.svelte';
  import type { RecipeDto } from '../lib/types';

  let { recipes }: { recipes: RecipeDto[] } = $props();

  const search = createSearch(model as SearchModel);
  let query = $state('');

  const active = $derived(isSearchable(query));
  const result = $derived(
    active ? searchRecipes(search, model.paths, recipes, query) : { recipes: [], guess: false },
  );
  const best = $derived(result.recipes[0]);
  // Filter the API's list instead of using the ranked one, so the tree keeps its usual order.
  const shown = $derived(active ? recipes.filter((r) => result.recipes.includes(r)) : recipes);

  function openBest(event: SubmitEvent) {
    event.preventDefault();
    if (best) navigate(`/routes/${best.path}`);
  }
</script>

<form class="recipe-search" role="search" data-testid="recipe-search" onsubmit={openBest}>
  <input
    type="search"
    class="form-control"
    placeholder="Search recipes"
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
      {#if result.recipes.length > 1}(+{result.recipes.length - 1} more){/if}
    {:else if active}
      No recipes match “{query.trim()}”
    {/if}
  </p>
</form>
{#if shown.length || !active}
  <IndexTree recipes={shown} />
{/if}
