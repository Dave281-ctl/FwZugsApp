<script lang="ts" module>
  export interface Crop {
    /** Left and top edge, as shares of the picture's width and height. */
    x: number;
    y: number;
    /** Side of the square, as a share of the width. */
    size: number;
  }
</script>

<script lang="ts">
  import Sheet from './Sheet.svelte';

  /**
   * Choose the part of a profile picture: move with a finger or the mouse, zoom with two fingers,
   * the wheel or the slider. The circle shows what the others see.
   */
  let {
    src,
    busy = false,
    onsave,
    onclose,
    onfail,
  }: {
    src: string;
    busy?: boolean;
    onsave: (crop: Crop) => void;
    onclose: () => void;
    /** The browser cannot show the picture (e.g. HEIC outside Safari). */
    onfail?: () => void;
  } = $props();

  const VIEW = 280;
  const MAX_ZOOM = 5;

  let natural = $state<{ w: number; h: number } | null>(null);
  let zoom = $state(1);
  let ox = $state(0);
  let oy = $state(0);

  const scale = $derived(natural ? (VIEW / Math.min(natural.w, natural.h)) * zoom : 1);
  const width = $derived(natural ? natural.w * scale : VIEW);
  const height = $derived(natural ? natural.h * scale : VIEW);

  /** The picture always covers the whole square. */
  function clamp(x: number, y: number, w = width, h = height) {
    ox = Math.min(0, Math.max(VIEW - w, x));
    oy = Math.min(0, Math.max(VIEW - h, y));
  }

  function loaded(e: Event) {
    const img = e.currentTarget as HTMLImageElement;
    natural = { w: img.naturalWidth, h: img.naturalHeight };
    zoom = 1;
    const s = VIEW / Math.min(natural.w, natural.h);
    clamp((VIEW - natural.w * s) / 2, (VIEW - natural.h * s) / 2, natural.w * s, natural.h * s);
  }

  /** Zoom around a point of the square (default: its middle). */
  function zoomTo(next: number, px = VIEW / 2, py = VIEW / 2) {
    if (!natural) return;
    const z = Math.min(MAX_ZOOM, Math.max(1, next));
    const ratio = z / zoom;
    const w = width * ratio;
    const h = height * ratio;
    zoom = z;
    clamp(px - (px - ox) * ratio, py - (py - oy) * ratio, w, h);
  }

  // Only for the calculation, never shown: no reactivity needed
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const pointers = new Map<number, { x: number; y: number }>();
  let pinch = 0;

  function down(e: PointerEvent) {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinch = distance();
  }

  function distance() {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  function move(e: PointerEvent) {
    const before = pointers.get(e.pointerId);
    if (!before) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      clamp(ox + e.clientX - before.x, oy + e.clientY - before.y);
    } else if (pinch > 0) {
      const now = distance();
      const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const [a, b] = [...pointers.values()];
      zoomTo(zoom * (now / pinch), (a!.x + b!.x) / 2 - box.left, (a!.y + b!.y) / 2 - box.top);
      pinch = now;
    }
  }

  function up(e: PointerEvent) {
    pointers.delete(e.pointerId);
    pinch = distance();
  }

  function wheel(e: WheelEvent) {
    e.preventDefault();
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    zoomTo(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX - box.left, e.clientY - box.top);
  }

  function save() {
    onsave({
      x: Math.max(0, -ox / width),
      y: Math.max(0, -oy / height),
      size: Math.min(1, VIEW / width),
    });
  }
</script>

<Sheet title="Bild ausrichten" {onclose}>
  <div class="content">
    <div
      class="frame"
      style:width="{VIEW}px"
      style:height="{VIEW}px"
      role="application"
      aria-label="Bildausschnitt: verschieben und zoomen"
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      onwheel={wheel}
    >
      <img
        {src}
        alt=""
        draggable="false"
        onload={loaded}
        onerror={() => onfail?.()}
        style:width="{width}px"
        style:height="{height}px"
        style:transform="translate({ox}px, {oy}px)"
      />
      <span class="circle"></span>
    </div>
    <label class="field zoom">
      <span>Zoom</span>
      <input
        type="range"
        min="1"
        max={MAX_ZOOM}
        step="0.01"
        value={zoom}
        oninput={(e) => zoomTo(Number(e.currentTarget.value))}
      />
    </label>
    <p class="hint">Verschieben, bis das Gesicht im Kreis ist.</p>
    <button class="btn btn-primary btn-block" disabled={!natural || busy} onclick={save}>
      Übernehmen
    </button>
  </div>
</Sheet>

<style>
  .frame {
    position: relative;
    margin: 0 auto;
    overflow: hidden;
    border-radius: 12px;
    background: var(--surface-2);
    touch-action: none;
    cursor: grab;
    user-select: none;
  }

  img {
    position: absolute;
    top: 0;
    left: 0;
    max-width: none;
    transform-origin: 0 0;
    pointer-events: none;
  }

  /* Darkens everything outside the circle */
  .circle {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    box-shadow: 0 0 0 999px rgb(0 0 0 / 55%);
    pointer-events: none;
  }

  .zoom {
    margin-top: 16px;
  }

  .zoom input {
    width: 100%;
  }
</style>
