<script lang="ts">
  import { buildTree, treeLines } from '../lib/tree';
  import type { RecipeDto } from '../lib/types';

  let { recipes }: { recipes: RecipeDto[] } = $props();
  const lines = $derived(treeLines(buildTree(recipes)));

  // Creating a DOM node per line is what makes a long index slow, so start with a few hundred and
  // double that whenever the reader gets near the end. Without IntersectionObserver, show all.
  const FIRST = 'IntersectionObserver' in window ? 300 : Infinity;
  // Assigned as the reader moves down; falls back to FIRST when the recipes change.
  let limit = $derived(recipes && FIRST);

  function growWhenNear(end: HTMLElement) {
    // Reading `limit` here re-runs this after each step, in case the end is still near.
    const next = limit * 2;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) limit = next;
      },
      { rootMargin: '1500px' },
    );
    observer.observe(end);
    return () => observer.disconnect();
  }

  // Smooth scrolling lags behind a held Tab key, so focus on the last link must add lines itself.
  function growOnLastLink(event: FocusEvent & { currentTarget: HTMLElement }) {
    if (event.target === event.currentTarget.lastElementChild) limit *= 2;
  }
</script>

<!-- prettier-ignore -->
<pre data-testid="index-tree" onfocusin={growOnLastLink} style="background:#fff;border-radius:8px;padding:2rem;max-width:700px;margin:2rem auto;font-size:1.1rem;">.
{#each lines.slice(0, limit) as l (l.key)}{l.prefix}{#if l.href}<a href={l.href} data-testid="index-link">{l.name}</a>{:else}{l.name}{/if}
{/each}    </pre>
{#if limit < lines.length}
  <div {@attach growWhenNear}></div>
{/if}
