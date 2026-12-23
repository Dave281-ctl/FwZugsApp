<script lang="ts">
  import { toast } from '../lib/toast.svelte';
</script>

{#if toast.message}
  {#key toast.id}
    <div class={['toast', { error: toast.kind === 'error' }]} role="status">
      <button onclick={() => (toast.message = '')}>{toast.message}</button>
    </div>
  {/key}
{/if}

<style>
  .toast {
    position: fixed;
    inset: auto 12px calc(72px + env(safe-area-inset-bottom));
    z-index: 50;
    display: flex;
    justify-content: center;
    animation: slide-up 0.2s ease-out;
  }

  button {
    max-width: 480px;
    padding: 12px 16px;
    border: 0;
    border-radius: 12px;
    background: var(--text);
    color: var(--bg);
    font: inherit;
    text-align: left;
    box-shadow: 0 6px 24px rgb(0 0 0 / 30%);
  }

  .error button {
    background: var(--danger);
    color: #fff;
  }

  @keyframes slide-up {
    from {
      transform: translateY(20px);
      opacity: 0;
    }
  }
</style>
