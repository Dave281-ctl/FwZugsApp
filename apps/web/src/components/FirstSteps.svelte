<script lang="ts">
  import { isMobile } from '../lib/push.svelte';
  import { app, isStandalone } from '../lib/state.svelte';
  import Icon from './Icon.svelte';

  /** For newcomers: disappears once everything is done or somebody hides it (plan 20.5). */
  const HIDDEN = 'fwzug:first-steps-hidden';
  let hidden = $state(localStorage.getItem(HIDDEN) === '1');

  const me = $derived(app.me!);
  const steps = $derived([
    {
      label: 'App auf dem Natel installieren',
      href: '/ich/hilfe',
      done: isStandalone() || !isMobile(),
    },
    { label: 'Mitteilungen einschalten', href: '/ich/mitteilungen', done: me.hasPush },
    {
      label: 'Telefonnummer eintragen',
      href: `/personen/${me.id}/bearbeiten`,
      done: Boolean(me.phone),
    },
    {
      label: 'Profilbild hinzufügen',
      href: `/personen/${me.id}/bearbeiten`,
      done: me.avatarUrl !== null,
    },
  ]);
  const open = $derived(steps.filter((s) => !s.done));

  function hide() {
    hidden = true;
    localStorage.setItem(HIDDEN, '1');
  }
</script>

{#if !hidden && open.length > 0}
  <h2 class="section-title">Erste Schritte</h2>
  <div class="card">
    {#each open as s (s.label)}
      <a class="list-item" href={s.href}>
        <span class="grow">{s.label}</span>
        <span class="muted"><Icon name="chevron" size={20} /></span>
      </a>
    {/each}
    <button class="list-item muted" onclick={hide}>Nicht mehr anzeigen</button>
  </div>
{/if}
