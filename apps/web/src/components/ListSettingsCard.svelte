<script lang="ts">
  import { app, can } from '../lib/state.svelte';
  import type { ListSettings } from '../lib/types';
  import SwitchRow from './SwitchRow.svelte';

  let { list = $bindable(), onchange }: { list: ListSettings; onchange: () => void } = $props();
</script>

<div class="card">
  <SwitchRow
    label="Bilder des Kaders"
    hint="Nur fürs Kader sichtbar"
    bind:checked={list.avatars}
    {onchange}
  />
  <SwitchRow label="Untertitel" bind:checked={list.subtitle} {onchange} />
  <SwitchRow label="Ort" bind:checked={list.location} {onchange} />
  <SwitchRow
    label="Teilnahme-Status"
    hint="Ob du dabei oder abgemeldet bist"
    bind:checked={list.status}
    {onchange}
  />
  {#if app.config?.modules.todos}
    <SwitchRow
      label="Meine ToDos"
      hint="Solche mit Fälligkeitsdatum"
      bind:checked={list.todos}
      {onchange}
    />
  {/if}
  {#if can('people.birthdays')}
    <SwitchRow
      label="Geburtstage"
      hint="Wie weit im Voraus, legt der Admin fest"
      bind:checked={list.birthdays}
      {onchange}
    />
  {/if}
</div>
