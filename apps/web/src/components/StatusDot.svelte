<script lang="ts">
  import Icon from './Icon.svelte';

  let { status }: { status: { color: string; done: boolean } } = $props();
</script>

<span class="dot" style:background={status.color}>
  {#if status.done}<Icon name="check" size={16} />{/if}
</span>

<style>
  .dot {
    flex: none;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    color: #fff;
  }
</style>
