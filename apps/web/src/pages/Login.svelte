<script lang="ts">
  import { api, errorMessage } from '../lib/api';
  import { app, isStandalone, loadMe } from '../lib/state.svelte';

  let step = $state<'email' | 'code'>('email');
  let email = $state(localStorage.getItem('fwzug.lastEmail') ?? '');
  let code = $state('');
  let busy = $state(false);
  let error = $state('');

  async function requestCode(e?: Event) {
    e?.preventDefault();
    busy = true;
    error = '';
    try {
      await api.post('/api/auth/request-code', { email });
      localStorage.setItem('fwzug.lastEmail', email.trim());
      step = 'code';
      code = '';
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
    }
  }

  async function verify(e: Event) {
    e.preventDefault();
    busy = true;
    error = '';
    try {
      await api.post('/api/auth/verify', { email, code, standalone: isStandalone() });
      await loadMe();
    } catch (err) {
      error = errorMessage(err);
    } finally {
      busy = false;
    }
  }
</script>

<main class="login">
  <img src={app.config?.branding.logoUrl} alt="" width="88" height="88" />
  <h1>{app.config?.branding.appName ?? 'FwZugsApp'}</h1>

  {#if step === 'email'}
    <form onsubmit={requestCode}>
      <label class="field">
        <span>E-Mail-Adresse</span>
        <!-- svelte-ignore a11y_autofocus -->
        <input
          class="input"
          type="email"
          autocomplete="email"
          inputmode="email"
          required
          autofocus
          bind:value={email}
        />
      </label>
      <button class="btn btn-primary btn-block" disabled={busy || !email}>Code senden</button>
      <p class="hint">Du erhältst einen 6-stelligen Code per Mail. Ein Passwort gibt es nicht.</p>
    </form>
  {:else}
    <form onsubmit={verify}>
      <p>
        Wir haben einen Code an <strong>{email}</strong> gesendet, falls die Adresse bei uns registriert
        ist.
      </p>
      <label class="field">
        <span>Code aus der Mail</span>
        <!-- svelte-ignore a11y_autofocus -->
        <input
          class="input code"
          inputmode="numeric"
          autocomplete="one-time-code"
          pattern={'[0-9]{6}'}
          maxlength="6"
          required
          autofocus
          bind:value={code}
        />
      </label>
      <button class="btn btn-primary btn-block" disabled={busy || code.length !== 6}>
        Anmelden
      </button>
      <div class="button-row">
        <button type="button" class="btn btn-text" onclick={() => requestCode()} disabled={busy}>
          Neuen Code senden
        </button>
        <button type="button" class="btn btn-text" onclick={() => (step = 'email')}>
          Andere Adresse
        </button>
      </div>
    </form>
  {/if}

  {#if error}<p class="error-text" role="alert">{error}</p>{/if}
</main>

<style>
  .login {
    max-width: 400px;
    margin: 0 auto;
    padding: calc(48px + env(safe-area-inset-top)) 24px 24px;
    text-align: center;
  }

  h1 {
    margin: 12px 0 32px;
  }

  form {
    text-align: left;
  }

  .code {
    font-size: 1.75rem;
    letter-spacing: 0.4em;
    text-align: center;
  }
</style>
