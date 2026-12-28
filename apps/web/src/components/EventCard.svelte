<script lang="ts">
  import { api, errorMessage } from '../lib/api';
  import { formatCountdown, formatDay, formatWhen } from '../lib/format';
  import { fitText } from '../lib/fitText';
  import { navigate } from '../lib/router.svelte';
  import { showToast } from '../lib/toast.svelte';
  import type { EventItem, ListSettings, Status } from '../lib/types';
  import Avatar from './Avatar.svelte';
  import CategoryIcon from './CategoryIcon.svelte';
  import Icon from './Icon.svelte';

  let {
    event = $bindable(),
    today,
    show,
    swipe = false,
  }: { event: EventItem; today: string; show: ListSettings; swipe?: boolean } = $props();

  const TRIGGER = 96;
  let dx = $state(0);
  let dragging = $state(false);
  let start: { x: number; y: number } | null = null;
  let moved = false;

  const away = $derived(event.myStatus === 'abgemeldet');
  const countdown = $derived(event.date ? formatCountdown(event.date, today) : '');
  const unofficial = $derived(!event.category.official);
  /** Responsible persons first (with a ring), then the rest of the Kader. */
  const faces = $derived([
    ...event.responsible.map((p) => ({ ...p, ring: true })),
    ...event.kader
      .filter((k) => !event.responsible.some((r) => r.id === k.id))
      .map((p) => ({ ...p, ring: false })),
  ]);
  /** Left: «Kann nicht» (or take it back). Right: «Bin dabei», unofficial events only. */
  const leftStatus = $derived<Status>(away ? 'offen' : 'abgemeldet');
  const canRight = $derived(unofficial && event.myStatus !== 'dabei');

  function down(e: PointerEvent) {
    moved = false;
    if (!swipe || !event.canRespond || !e.isPrimary || e.button !== 0) return;
    start = { x: e.clientX, y: e.clientY };
  }

  function move(e: PointerEvent) {
    if (!start) return;
    const x = e.clientX - start.x;
    if (!dragging) {
      if (Math.abs(x) < 12 || Math.abs(x) < Math.abs(e.clientY - start.y)) return;
      dragging = true;
      moved = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    dx = Math.max(-160, Math.min(canRight ? 160 : 0, x));
  }

  function up() {
    const distance = dx;
    cancel();
    if (distance <= -TRIGGER) respond(leftStatus);
    else if (distance >= TRIGGER) respond('dabei');
  }

  function cancel() {
    start = null;
    dragging = false;
    dx = 0;
  }

  async function respond(status: Status) {
    const before = event.myStatus;
    event.myStatus = status;
    try {
      await api.put(`/api/events/${event.id}/status`, { status });
      showToast(
        status === 'abgemeldet'
          ? 'Abgemeldet'
          : status === 'dabei'
            ? 'Du bist dabei'
            : 'Abmeldung zurückgenommen',
      );
    } catch (err) {
      event.myStatus = before;
      showToast(errorMessage(err), 'error');
    }
  }

  function open(e: MouseEvent) {
    // The internal link handler must not open the event after a swipe
    e.preventDefault();
    if (!moved) navigate(`/termine/${event.id}`);
  }
</script>

<div class="swipe">
  {#if dx < 0}
    <span class={['action left', { armed: dx <= -TRIGGER }]}>
      {away ? 'Doch dabei' : 'Kann nicht'}
    </span>
  {:else if dx > 0}
    <span class={['action right', { armed: dx >= TRIGGER }]}>Bin dabei</span>
  {/if}

  <a
    href="/termine/{event.id}"
    class={['event', { unofficial, away, dragging }]}
    style:--category={event.category.color}
    style:transform={dx ? `translateX(${dx}px)` : undefined}
    draggable="false"
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={cancel}
    onclick={open}
  >
    <span class="row">
      <CategoryIcon category={event.category} size={26} />
      <span class="name" {@attach fitText({ min: 17, max: 26 })}>{event.title}</span>
      {#if countdown}<span class="countdown">{countdown}</span>{/if}
    </span>
    <span class="row">
      <span class="when">{formatWhen(event, today)}</span>
      {#if show.avatars && faces.length > 0}
        <span
          class={['avatars', { planned: event.planning }]}
          style:--planning={event.planning?.color}
          title={event.planning ? `Planung: ${event.planning.name}` : undefined}
        >
          {#each faces.slice(0, 6) as p (p.id)}
            <span class={['av', { off: p.away, ring: p.ring }]}>
              <Avatar person={p} size={28} />
            </span>
          {/each}
          {#if faces.length > 6}<span class="more">+{faces.length - 6}</span>{/if}
        </span>
      {:else if event.planning}
        <span
          class="planning-dot"
          style:--planning={event.planning.color}
          title="Planung: {event.planning.name}"
        ></span>
      {/if}
      {#if event.planning}
        <span class="visually-hidden">Planung: {event.planning.name}</span>
      {/if}
    </span>
    {#if show.subtitle && event.subtitle}<span class="line">{event.subtitle}</span>{/if}
    {#if show.location && event.location}
      <span class="line place"><Icon name="pin" size={16} /> {event.location}</span>
    {/if}
    {#if event.urgency || (show.status && (away || event.myStatus === 'dabei'))}
      <span class="badges">
        {#if event.urgency === 'dringend'}
          <span class="badge urgent">
            ⚠ Dringend · bis {formatDay(event.relevantUntil ?? today)}
          </span>
        {:else if event.urgency === 'wichtig'}
          <span class="badge important">
            ❗ Wichtig · bis {formatDay(event.relevantUntil ?? today)}
          </span>
        {/if}
        {#if show.status && away}
          <span class="badge"><Icon name="close" size={14} /> Abgemeldet</span>
        {:else if show.status && event.myStatus === 'dabei'}
          <span class="badge yes"><Icon name="check" size={14} /> Dabei</span>
        {/if}
      </span>
    {/if}
  </a>
</div>

<style>
  .swipe {
    position: relative;
    margin: 0 12px 10px;
  }

  .action {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    padding: 0 20px;
    border-radius: var(--radius);
    font-weight: 600;
    background: var(--surface-2);
    color: var(--text-muted);
  }

  .action.left {
    justify-content: flex-end;
  }

  .action.left.armed {
    background: var(--danger);
    color: #fff;
  }

  .action.right.armed {
    background: var(--ok);
    color: #fff;
  }

  .event {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 14px 14px 14px 18px;
    border-radius: var(--radius);
    background: var(--surface);
    color: inherit;
    text-decoration: none;
    overflow: hidden;
    touch-action: pan-y;
    user-select: none;
    transition: transform 0.18s;
  }

  .event.dragging {
    transition: none;
  }

  /* Thin edge in the category colour: solid = official, dashed = unofficial */
  .event::before {
    content: '';
    position: absolute;
    inset: 0 auto 0 0;
    border-left: 4px solid var(--category);
  }

  .event.unofficial::before {
    border-left-style: dashed;
  }

  .event.away .name,
  .event.away .when,
  .event.away .line {
    opacity: 0.5;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 30px;
  }

  .name {
    flex: 1;
    min-width: 0;
    font-size: 26px;
    font-weight: 650;
    line-height: 1.25;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .when {
    flex: 1;
    min-width: 0;
  }

  /* Small, at the end of the title line: the title gets a bit smaller, the card not higher */
  .countdown {
    flex: none;
    align-self: flex-start;
    margin-top: 4px;
    font-size: 0.8rem;
    color: var(--text-muted);
    white-space: nowrap;
  }

  .event.away .countdown {
    opacity: 0.5;
  }

  .avatars {
    display: flex;
    align-items: center;
  }

  /* Kader only: the planning status as a coloured area behind the pictures */
  .avatars.planned {
    --edge: var(--planning);
    padding: 3px 5px;
    border-radius: 999px;
    background: var(--planning);
  }

  .planned .more {
    padding: 0 6px;
    border-radius: 999px;
    background: var(--surface);
  }

  .planning-dot {
    flex: none;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--planning);
  }

  .av {
    display: flex;
    border-radius: 50%;
    border: 2px solid var(--edge, var(--surface));
  }

  .av + .av {
    margin-left: -6px;
  }

  /* Responsible: a ring in the app colour, outside the white separating edge */
  .av.ring {
    box-shadow: 0 0 0 2px var(--color-primary);
    position: relative;
    z-index: 1;
  }

  .av.ring + .av {
    margin-left: -2px;
  }

  .av.off {
    opacity: 0.25;
    filter: grayscale(1);
  }

  .more {
    margin-left: 4px;
    font-size: 0.8rem;
    color: var(--text-muted);
  }

  .line {
    font-size: 0.9rem;
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .place {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .badges {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
</style>
