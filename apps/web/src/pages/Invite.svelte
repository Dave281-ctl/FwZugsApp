<script lang="ts">
  import { api, errorMessage } from '../lib/api';
  import { navigate } from '../lib/router.svelte';
  import { app, isStandalone, loadMe } from '../lib/state.svelte';

  let { token }: { token: string } = $props();

  interface InviteInfo {
    email: string;
    firstName: string | null;
    lastName: string | null;
    rank: { name: string; short: string };
  }

  let info = $state<InviteInfo | null>(null);
  let loadError = $state('');
  let firstName = $state('');
  let lastName = $state('');
  let phone = $state('');
  let busy = $state(false);
  let error = $state('');

  $effect(() => {
    api
      .get<InviteInfo>(`/api/invite/${encodeURIComponent(token)}`)
      .then((data) => {
        info = data;
        firstName = data.firstName ?? '';
        lastName = data.lastName ?? '';
      })
      .catch((err: unknown) => (loadError = errorMessage(err)));
  });

  async function accept(e: Event) {
    e.preventDefault();
    busy = true;
    error = '';
    try {
      await api.post(`/api/invite/${encodeURIComponent(token)}/accept`, {
        firstName,
        lastName,
        phone,
        standalone: isStandalone(),
      });
      await loadMe();
      navigate('/termine', { replace: true });
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
    }
  }
</script>

<main class="invite">
  <img src={app.config?.branding.logoUrl} alt="" width="72" height="72" />
  <h1>Willkommen</h1>

  {#if loadError}
    <p class="error-text">{loadError}</p>
    <p class="muted">Bitte das Kader um eine neue Einladung.</p>
    <a class="btn btn-outline" href="/">Zur Anmeldung</a>
  {:else if info}
    <p>
      Du bist zu <strong>{app.config?.branding.appName}</strong> eingeladen, als
      <strong>{info.rank.name}</strong> mit der Adresse <strong>{info.email}</strong>.
    </p>
    <form onsubmit={accept}>
      <label class="field">
        <span>Vorname</span>
        <input class="input" autocomplete="given-name" required bind:value={firstName} />
      </label>
      <label class="field">
        <span>Nachname</span>
        <input class="input" autocomplete="family-name" required bind:value={lastName} />
      </label>
      <label class="field">
        <span>Natelnummer (optional)</span>
        <input class="input" type="tel" autocomplete="tel" bind:value={phone} />
      </label>
      <button class="btn btn-primary btn-block" disabled={busy}>Konto erstellen</button>
    </form>
    {#if error}<p class="error-text" role="alert">{error}</p>{/if}
  {:else}
    <p class="muted">Einladung wird geprüft …</p>
  {/if}
</main>

<style>
  .invite {
    max-width: 420px;
    margin: 0 auto;
    padding: calc(40px + env(safe-area-inset-top)) 24px 24px;
  }

  h1 {
    margin: 12px 0;
  }

  form {
    margin-top: 24px;
  }
</style>
