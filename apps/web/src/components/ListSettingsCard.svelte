<script lang="ts">
  import type { ListSettings } from '../lib/types';
  import SwitchRow from './SwitchRow.svelte';

  let { list = $bindable(), onchange }: { list: ListSettings; onchange: () => void } = $props();
</script>

<div class="card">
  <SwitchRow label="Avatare des Kaders" bind:checked={list.avatars} {onchange} />
  <SwitchRow label="Untertitel" bind:checked={list.subtitle} {onchange} />
  <SwitchRow label="Ort" bind:checked={list.location} {onchange} />
  <SwitchRow
    label="Teilnahme-Status"
    hint="Ob du dabei oder abgemeldet bist"
    bind:checked={list.status}
    {onchange}
  />
</div>
