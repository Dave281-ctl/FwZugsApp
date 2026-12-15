<script lang="ts">
  import type { IconName } from '../lib/icons';
  import Icon from './Icon.svelte';

  let { href, icon, label, hint }: { href: string; icon: IconName; label: string; hint?: string } =
    $props();
</script>

<a class="list-item" {href}>
  <span class="leading"><Icon name={icon} /></span>
  <span class="grow">
    <span class="title">{label}</span>
    {#if hint}<span class="sub">{hint}</span>{/if}
  </span>
  <span class="muted"><Icon name="chevron" size={20} /></span>
</a>
