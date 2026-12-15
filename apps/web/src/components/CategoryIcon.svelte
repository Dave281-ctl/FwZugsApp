<script lang="ts">
  import { CATEGORY_ICONS } from '../lib/categoryIcons';

  let {
    category,
    size = 24,
  }: { category: { icon: string; iconUrl: string | null; color: string }; size?: number } =
    $props();
</script>

{#if category.iconUrl}
  <img src={category.iconUrl} alt="" width={size} height={size} />
{:else}
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={category.color}
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <!-- eslint-disable-next-line svelte/no-at-html-tags -- static icon strings -->
    {@html (CATEGORY_ICONS[category.icon] ?? CATEGORY_ICONS.star)?.svg}
  </svg>
{/if}

<style>
  img,
  svg {
    flex: none;
  }
</style>
