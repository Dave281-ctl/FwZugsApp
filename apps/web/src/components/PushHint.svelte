<script lang="ts">
  import { api } from '../lib/api';
  import { push } from '../lib/push.svelte';
  import { app, isStandalone } from '../lib/state.svelte';
  import PushSetup from './PushSetup.svelte';
  import Sheet from './Sheet.svelte';

  /** Right after the first start of the installed app, otherwise about once a month (plan 9.7). */
  const ASKED = 'fwzug-push-asked';
  let open = $state(false);

  $effect(() => {
    if (!app.me || app.me.hasPush || open) return;
    if (!['off', 'install', 'denied'].includes(push.status)) return;
    const firstStart = isStandalone() && !localStorage.getItem(ASKED);
    if (!app.me.pushHint && !firstStart) return;
    const timer = setTimeout(() => {
      open = true;
      localStorage.setItem(ASKED, '1');
      if (app.me) app.me.pushHint = false;
      api.post('/api/me/push-hint').catch(() => {});
    }, 1500);
    return () => clearTimeout(timer);
  });
</script>

{#if open}
  <Sheet title="Nichts mehr verpassen" onclose={() => (open = false)}>
    <div class="content">
      <p>
        Mit Push-Mitteilungen siehst du neue Termine und Nachrichten sofort. Nachtruhe und Ferien
        stellst du selbst ein.
      </p>
      <PushSetup ondone={() => (open = false)} />
      <button class="btn btn-text btn-block" onclick={() => (open = false)}>Später</button>
    </div>
  </Sheet>
{/if}

<style>
  p {
    margin: 0 0 16px;
  }

  .btn-block {
    margin-top: 8px;
  }
</style>
