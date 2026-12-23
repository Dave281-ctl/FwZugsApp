<script lang="ts">
  import { formatCountdown, formatDay } from '../lib/format';
  import { displayName } from '../lib/state.svelte';
  import type { Birthday } from '../lib/types';
  import Avatar from './Avatar.svelte';

  /** Small line in the event list: as low as a ToDo, so the events stay in front. */
  let { birthday, today }: { birthday: Birthday; today: string } = $props();

  const isToday = $derived(birthday.date === today);
</script>

<a class={['birthday', { today: isToday }]} href="/personen/{birthday.id}">
  <Avatar person={birthday} size={32} />
  <span class="grow">
    <span class="text">🎂 {displayName(birthday)} wird {birthday.age}</span>
    <span class="sub">
      {isToday
        ? 'heute'
        : `${formatDay(birthday.date, today)} · ${formatCountdown(birthday.date, today)}`}
    </span>
  </span>
</a>

<style>
  .birthday {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    margin: 0 12px 10px;
    padding: 8px 14px;
    border-radius: var(--radius);
    background: var(--surface);
    color: inherit;
    text-decoration: none;
  }

  .birthday.today {
    background: color-mix(in srgb, var(--warning) 22%, var(--surface));
  }

  .text {
    font-weight: 500;
  }
</style>
