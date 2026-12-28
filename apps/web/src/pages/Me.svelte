<script lang="ts">
  import Avatar from '../components/Avatar.svelte';
  import ListLink from '../components/ListLink.svelte';
  import TopBar from '../components/TopBar.svelte';
  import { api, errorMessage } from '../lib/api';
  import { navigate } from '../lib/router.svelte';
  import { app, applyTheme, can, displayName } from '../lib/state.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { Theme } from '../lib/types';

  const me = $derived(app.me!);

  async function setTheme(theme: Theme) {
    applyTheme(theme);
    try {
      await api.put('/api/me/settings', { theme });
      me.settings.theme = theme;
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  }

  async function logout() {
    await api.post('/api/auth/logout').catch(() => {});
    app.me = null;
    navigate('/', { replace: true });
  }
</script>

<div class="page">
  <TopBar title="Ich" back="/start" />

  <a class="card profile" href="/personen/{me.id}">
    <Avatar person={me} size={64} />
    <span class="grow">
      <span class="title">{displayName(me)}</span>
      <span class="sub">
        {me.rank?.name ?? ''} · {me.group === 'kader' ? 'Kader' : 'Mannschaft'}
      </span>
    </span>
  </a>

  <h2 class="section-title">Einstellungen</h2>
  <div class="card">
    <ListLink href="/personen/{me.id}/bearbeiten" icon="edit" label="Profil bearbeiten" />
    <ListLink
      href="/ich/mitteilungen"
      icon="bell"
      label="Mitteilungen"
      hint="Push, Mail und Erinnerungen"
    />
    <ListLink href="/ich/ferien" icon="moon" label="Nachtruhe und Ferien" />
    <ListLink href="/ich/geraete" icon="devices" label="Geräte" hint="Wo du angemeldet bist" />
    <ListLink href="/ich/terminliste" icon="list" label="Darstellung Terminliste" />
    <ListLink
      href="/ich/kalender-abo"
      icon="calendar"
      label="Kalender-Abo"
      hint="Deine Termine im Kalender des Natels"
    />
  </div>

  <h2 class="section-title">Darstellung</h2>
  <div class="card padded">
    <div class="segmented" role="radiogroup" aria-label="Darstellung">
      {#each [['dark', 'Dunkel'], ['light', 'Hell'], ['system', 'Wie System']] as [value, label] (value)}
        <button
          role="radio"
          aria-checked={me.settings.theme === value}
          class={{ active: me.settings.theme === value }}
          onclick={() => setTheme(value as Theme)}
        >
          {label}
        </button>
      {/each}
    </div>
  </div>

  {#if can('users.invite') || me.isAdmin}
    <h2 class="section-title">Verwaltung</h2>
    <div class="card">
      {#if can('users.invite')}
        <ListLink href="/einladen" icon="invite" label="Personen einladen" />
      {/if}
      {#if me.isAdmin}
        <ListLink href="/admin" icon="shield" label="Admin-Bereich" />
      {/if}
    </div>
  {/if}

  <h2 class="section-title">Hilfe</h2>
  <div class="card">
    <ListLink href="/ich/hilfe" icon="help" label="Einführung nochmals ansehen" />
    <ListLink
      href="/ich/datenschutz"
      icon="info"
      label="Datenschutz und Kleingedrucktes"
      hint="Version {app.config?.version}"
    />
  </div>

  <div class="content">
    <button class="btn btn-outline btn-block" onclick={logout}>Abmelden</button>
  </div>
</div>

<style>
  .profile {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 16px;
    text-decoration: none;
    color: inherit;
  }

  .profile .title {
    font-size: 1.15rem;
  }
</style>
