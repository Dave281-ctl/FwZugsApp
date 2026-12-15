<script lang="ts">
  import TopBar from '../../components/TopBar.svelte';
  import { api, errorMessage } from '../../lib/api';
  import { app, loadConfig } from '../../lib/state.svelte';
  import { showToast } from '../../lib/toast.svelte';

  interface BrandingSettings {
    appName: string;
    primaryColor: string;
    secondaryColor: string;
    logo: string | null;
    version: number;
  }

  let form = $state({ appName: '', primaryColor: '#B3261E', secondaryColor: '#2B2F36' });
  let hasLogo = $state(false);
  let busy = $state(false);

  $effect(() => {
    api.get<{ branding: BrandingSettings }>('/api/admin/settings').then(({ branding }) => {
      form = {
        appName: branding.appName,
        primaryColor: branding.primaryColor,
        secondaryColor: branding.secondaryColor,
      };
      hasLogo = branding.logo !== null;
    });
  });

  /** Plan 11: red also means «urgent», so a red primary colour gets a hint. */
  const isReddish = $derived.by(() => {
    const hex = form.primaryColor.replace('#', '');
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [
      number,
      number,
      number,
    ];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max - min < 0.15 || max !== r) return false;
    const hue = (60 * ((g - b) / (max - min)) + 360) % 360;
    return hue < 20 || hue > 340;
  });

  async function save(e: Event) {
    e.preventDefault();
    busy = true;
    try {
      await api.put('/api/admin/branding', {
        ...form,
        primaryColor: form.primaryColor.toUpperCase(),
        secondaryColor: form.secondaryColor.toUpperCase(),
      });
      await loadConfig();
      showToast('Branding gespeichert');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      busy = false;
    }
  }

  async function uploadLogo(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const data = new FormData();
    data.append('file', file);
    try {
      await api.put('/api/admin/branding/logo', data);
      hasLogo = true;
      await loadConfig();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    } finally {
      input.value = '';
    }
  }

  async function removeLogo() {
    await api.del('/api/admin/branding/logo');
    hasLogo = false;
    await loadConfig();
  }
</script>

<div class="page">
  <TopBar title="Branding" back="/admin" />

  <form class="content" onsubmit={save}>
    <label class="field">
      <span>App-Name</span>
      <input class="input" required maxlength="40" bind:value={form.appName} />
    </label>
    <div class="colors">
      <label class="field">
        <span>Primärfarbe (Akzente)</span>
        <span class="color">
          <input type="color" bind:value={form.primaryColor} /><input
            class="input"
            bind:value={form.primaryColor}
          />
        </span>
      </label>
      <label class="field">
        <span>Sekundärfarbe (Icon-Hintergrund)</span>
        <span class="color">
          <input type="color" bind:value={form.secondaryColor} /><input
            class="input"
            bind:value={form.secondaryColor}
          />
        </span>
      </label>
    </div>
    {#if isReddish}
      <p class="notice">
        Rot bedeutet in der App auch «Dringend». Mit einer roten Primärfarbe sind dringende Hinweise
        schwerer zu erkennen.
      </p>
    {/if}
    <button class="btn btn-primary btn-block" disabled={busy}>Speichern</button>
  </form>

  <h2 class="section-title">Logo und App-Icon</h2>
  <div class="card padded logo">
    <img src={app.config?.branding.logoUrl} alt="Logo" width="72" height="72" />
    <img
      src="/icons/icon-192.png?v={app.config?.branding.logoUrl.split('v=')[1]}"
      alt="App-Icon"
      width="72"
      height="72"
      class="icon"
    />
    <div class="button-row">
      <label class="btn btn-outline">
        Logo hochladen
        <input type="file" accept="image/png,image/jpeg,image/webp" hidden onchange={uploadLogo} />
      </label>
      {#if hasLogo}
        <button class="btn btn-text" onclick={removeLogo}>Standard-Logo</button>
      {/if}
    </div>
  </div>
  <p class="hint content">
    Das App-Icon entsteht automatisch aus Logo und Sekundärfarbe. Bereits installierte Apps
    übernehmen ein neues Icon teils erst nach einer Neuinstallation.
  </p>
</div>

<style>
  .colors {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }

  .color {
    display: flex;
    gap: 8px;
  }

  input[type='color'] {
    flex: none;
    width: 48px;
    height: 48px;
    padding: 0;
    border: 0;
    border-radius: 12px;
    background: none;
  }

  .logo {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 16px;
  }

  .logo .button-row {
    margin: 0;
  }

  .icon {
    border-radius: 16px;
  }
</style>
