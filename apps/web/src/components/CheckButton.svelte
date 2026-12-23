<script lang="ts">
  import Icon from './Icon.svelte';

  let {
    checked,
    label,
    disabled = false,
    onclick,
  }: { checked: boolean; label: string; disabled?: boolean; onclick: () => void } = $props();
</script>

<button
  class="check"
  role="checkbox"
  aria-checked={checked}
  aria-label={label}
  {disabled}
  {onclick}
>
  <span class={{ checked }}>
    {#if checked}<Icon name="check" size={18} />{/if}
  </span>
</button>

<style>
  .check {
    flex: none;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    margin-left: -10px;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
  }

  .check:disabled {
    cursor: default;
    opacity: 0.4;
  }

  span {
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    border: 2px solid var(--text-muted);
    border-radius: 50%;
    color: #fff;
  }

  .checked {
    border-color: var(--ok);
    background: var(--ok);
  }
</style>
