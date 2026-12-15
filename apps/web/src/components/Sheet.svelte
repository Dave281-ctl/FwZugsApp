<script lang="ts">
  import type { Snippet } from 'svelte';

  let { title, onclose, children }: { title?: string; onclose: () => void; children: Snippet } =
    $props();

  /** The native dialog takes care of focus, Escape and the background. */
  function show(node: HTMLDialogElement) {
    node.showModal();
  }
</script>

<dialog
  {@attach show}
  aria-label={title}
  {onclose}
  onclick={(e) => e.target === e.currentTarget && onclose()}
>
  <div class="body">
    <div class="handle"></div>
    {#if title}<h2>{title}</h2>{/if}
    {@render children()}
  </div>
</dialog>

<style>
  dialog {
    width: 100%;
    max-width: 640px;
    max-height: 85dvh;
    margin: auto auto 0;
    padding: 0;
    border: 0;
    border-radius: 20px 20px 0 0;
    background: var(--surface);
    color: var(--text);
    overflow-y: auto;
    overscroll-behavior: contain;
    animation: up 0.18s ease-out;
  }

  dialog::backdrop {
    background: rgb(0 0 0 / 50%);
  }

  @keyframes up {
    from {
      transform: translateY(30%);
      opacity: 0;
    }
  }

  .body {
    padding: 8px 0 calc(16px + env(safe-area-inset-bottom));
  }

  .handle {
    width: 36px;
    height: 4px;
    margin: 0 auto 8px;
    border-radius: 2px;
    background: var(--border);
  }

  h2 {
    margin: 0 16px 8px;
    font-size: 1.1rem;
  }
</style>
