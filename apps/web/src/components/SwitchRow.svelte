<script lang="ts">
  let {
    label,
    hint,
    checked = $bindable(),
    onchange,
  }: { label: string; hint?: string; checked: boolean; onchange?: () => void } = $props();
</script>

<label class="switch-row">
  <span class="grow">
    <span>{label}</span>
    {#if hint}<span class="hint-text">{hint}</span>{/if}
  </span>
  <input type="checkbox" class="switch" bind:checked {onchange} />
</label>

<style>
  .hint-text {
    font-size: 0.875rem;
    color: var(--text-muted);
  }
</style>
