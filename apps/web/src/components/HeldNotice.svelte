<script lang="ts">
  import { formatDayShort, formatTime } from '../lib/format';
  import type { Held, PersonRef } from '../lib/types';

  /** Plan 9.5. Not a dialog: the keyboard stays open and one can go on writing. */
  let { held, onclose }: { held: Held; onclose: () => void } = $props();

  const SHOW_MS = 6000;
  let offset = $state(0);
  let start = 0;

  $effect(() => {
    const timer = setTimeout(onclose, SHOW_MS);
    return () => clearTimeout(timer);
  });

  function names(people: PersonRef[]): string {
    if (people.length > 3) return `${people.length} Personen`;
    const list = people.map((p) => p.firstName ?? 'Jemand');
    return list.length > 1 ? `${list.slice(0, -1).join(', ')} und ${list.at(-1)}` : (list[0] ?? '');
  }
  const many = (people: PersonRef[]) => people.length > 1;

  const away = $derived.by(() => {
    const days = [...new Set(held.absent.map((a) => a.until))].sort();
    return days.map((until) => ({
      until,
      people: held.absent.filter((a) => a.until === until).map((a) => a.person),
    }));
  });
</script>

<button
  class="notice"
  aria-label="Hinweis schliessen"
  style:transform="translateY({offset}px)"
  onpointerdown={(e) => {
    e.preventDefault(); // keeps the keyboard open
    start = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  }}
  onpointermove={(e) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) offset = Math.max(0, e.clientY - start);
  }}
  onpointerup={() => (offset > 30 || offset < 5 ? onclose() : (offset = 0))}
  onpointercancel={() => (offset = 0)}
  onkeydown={(e) => e.key === 'Enter' && onclose()}
>
  <span class="handle"></span>
  <span role="status">
    {#each held.quiet as q (q.at)}
      <span class="line">
        🌙 {names(q.people)}
        {many(q.people) ? 'erhalten' : 'erhält'} die Mitteilung um {formatTime(q.at)}
      </span>
    {/each}
    {#each away as a (a.until)}
      <span class="line">
        🏖 {names(a.people)}
        {many(a.people) ? 'sind' : 'ist'} bis {formatDayShort(a.until)} abwesend
      </span>
    {/each}
  </span>
</button>

<style>
  .notice {
    flex: none;
    margin: 0 8px;
    padding: 8px 16px 12px;
    border: 1px solid var(--border);
    border-bottom: 0;
    border-radius: 16px 16px 0 0;
    background: var(--surface-2);
    color: var(--text);
    font: inherit;
    font-size: 0.9rem;
    text-align: left;
    touch-action: none;
    cursor: pointer;
    animation: up 0.2s ease-out;
  }

  .handle {
    display: block;
    width: 36px;
    height: 4px;
    margin: 0 auto 8px;
    border-radius: 2px;
    background: var(--border);
  }

  .line {
    display: block;
  }

  .line + .line {
    margin-top: 4px;
  }

  @keyframes up {
    from {
      transform: translateY(40px);
      opacity: 0;
    }
  }
</style>
