<script lang="ts">
  import { errorMessage } from '../lib/api';
  import { enablePush, isIos, push } from '../lib/push.svelte';
  import { showToast } from '../lib/toast.svelte';
  import InstallGuide from './InstallGuide.svelte';

  let { ondone }: { ondone?: () => void } = $props();
  let busy = $state(false);

  async function enable() {
    busy = true;
    try {
      if (await enablePush()) {
        showToast('Push ist eingeschaltet');
        ondone?.();
      }
    } catch (err) {
      showToast(`Push lässt sich nicht einschalten: ${errorMessage(err)}`, 'error');
    } finally {
      busy = false;
    }
  }
</script>

{#if push.status === 'on'}
  <p>✅ Push ist auf diesem Gerät eingeschaltet.</p>
{:else if push.status === 'off'}
  <button type="button" class="btn btn-primary" disabled={busy} onclick={enable}>
    Push einschalten
  </button>
{:else if push.status === 'install'}
  <p>Auf dem iPhone gibt es Push nur in der installierten App:</p>
  <InstallGuide />
{:else if push.status === 'denied'}
  <p>
    Mitteilungen sind für diese App gesperrt.
    {#if isIos()}
      Erlaube sie unter «Einstellungen → Mitteilungen».
    {:else}
      Erlaube sie in den Einstellungen des Browsers oder der App unter «Benachrichtigungen».
    {/if}
    Öffne die App danach neu.
  </p>
{:else if push.status === 'unsupported'}
  <p>Dieser Browser kennt keine Push-Mitteilungen.</p>
{/if}

<style>
  p {
    margin: 0 0 12px;
  }
</style>
