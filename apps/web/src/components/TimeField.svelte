<script lang="ts">
  import Sheet from './Sheet.svelte';

  /**
   * Time input with two taps: hour, then minute. Easier on the phone than the native wheel.
   * from: start time, offers the end as a duration.
   */
  let {
    label,
    value = $bindable(''),
    from = '',
    clearable = false,
  }: { label: string; value?: string; from?: string; clearable?: boolean } = $props();

  let open = $state(false);
  let hour = $state<number | null>(null);

  const HOURS = Array.from({ length: 24 }, (_, i) => i);
  const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);
  const DURATIONS = [60, 90, 120, 150, 180, 240];

  const pad = (n: number) => String(n).padStart(2, '0');
  const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const toClock = (m: number) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
  const durationText = (m: number) => `+${Math.floor(m / 60)}${m % 60 ? '½' : ''} h`;

  const minute = $derived(value ? Number(value.slice(3, 5)) : null);

  function show() {
    // Without a value the end starts one hour after the start
    hour = value ? Number(value.slice(0, 2)) : from ? (Number(from.slice(0, 2)) + 1) % 24 : null;
    open = true;
  }

  function set(next: string) {
    value = next;
    open = false;
  }
</script>

<div class="field">
  <span>{label}</span>
  <button type="button" class={['input time', { empty: !value }]} onclick={show}>
    {value || '–'}
  </button>
</div>

{#if open}
  <Sheet title={label} onclose={() => (open = false)}>
    <div class="content">
      {#if from}
        <p class="label">Dauer ab {from}</p>
        <div class="grid">
          {#each DURATIONS as d (d)}
            <button type="button" onclick={() => set(toClock(toMinutes(from) + d))}>
              {durationText(d)}
            </button>
          {/each}
        </div>
      {/if}
      <p class="label">Stunde</p>
      <div class="grid">
        {#each HOURS as h (h)}
          <button type="button" class={{ active: hour === h }} onclick={() => (hour = h)}>
            {pad(h)}
          </button>
        {/each}
      </div>
      <p class="label">Minute</p>
      <div class="grid">
        {#each MINUTES as m (m)}
          <button
            type="button"
            class={{ active: hour !== null && value.startsWith(pad(hour)) && minute === m }}
            disabled={hour === null}
            onclick={() => hour !== null && set(`${pad(hour)}:${pad(m)}`)}
          >
            :{pad(m)}
          </button>
        {/each}
      </div>
      {#if clearable && value}
        <button type="button" class="btn btn-text btn-block" onclick={() => set('')}>
          Ohne {label}
        </button>
      {/if}
    </div>
  </Sheet>
{/if}

<style>
  .time {
    text-align: left;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }

  .time.empty {
    color: var(--text-muted);
  }

  .label {
    margin: 12px 0 6px;
    font-size: 0.85rem;
    color: var(--text-muted);
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 6px;
  }

  .grid button {
    min-height: 44px;
    border: 1.5px solid var(--border);
    border-radius: 10px;
    background: none;
    color: inherit;
    font: inherit;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }

  .grid button.active {
    border-color: var(--text);
    background: var(--surface-2);
    font-weight: 600;
  }

  .grid button:disabled {
    opacity: 0.4;
    cursor: default;
  }

  .btn-block {
    margin-top: 12px;
  }
</style>
