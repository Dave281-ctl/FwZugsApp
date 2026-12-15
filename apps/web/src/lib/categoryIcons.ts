/** Built-in pictograms for event categories (24×24, stroke). Static strings only. */
export const CATEGORY_ICONS: Record<string, { label: string; svg: string }> = {
  helmet: {
    label: 'Helm',
    svg: '<path d="M4 16a8 8 0 0 1 16 0"/><path d="M2 16h20v2a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1zM12 8v8M10 5h4v3h-4z"/>',
  },
  flame: {
    label: 'Flamme',
    svg: '<path d="M12 3c1 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-5 3-6 0 2 1 4 2 4 1-3 0-6 1-9z"/>',
  },
  mask: {
    label: 'Atemschutz',
    svg: '<path d="M6 4h12v7a6 6 0 0 1-12 0z"/><path d="M8 8h8"/><circle cx="12" cy="17" r="3.5"/>',
  },
  truck: {
    label: 'Fahrzeug',
    svg: '<path d="M2 7h12v10H2zM14 10h4l4 4v3h-8z"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>',
  },
  ladder: { label: 'Leiter', svg: '<path d="M8 3v18M16 3v18M8 7h8M8 11h8M8 15h8M8 19h8"/>' },
  drop: { label: 'Wasser', svg: '<path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z"/>' },
  cross: { label: 'Sanität', svg: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>' },
  radio: {
    label: 'Funk',
    svg: '<rect x="7" y="8" width="10" height="13" rx="2"/><path d="M9 8V3M10 12h4M10 16h4"/>',
  },
  tool: {
    label: 'Technik',
    svg: '<path d="M14 7a4 4 0 0 1 5-4l-3 3 2 2 3-3a4 4 0 0 1-5 5l-8 9a2 2 0 0 1-3-3z"/>',
  },
  warning: { label: 'Gefahr', svg: '<path d="M12 4 2.5 20h19zM12 10v5M12 17.5v.5"/>' },
  book: {
    label: 'Kurs',
    svg: '<path d="M4 5c3-1 6-1 8 1 2-2 5-2 8-1v13c-3-1-6-1-8 1-2-2-5-2-8-1zM12 6v13"/>',
  },
  meeting: {
    label: 'Sitzung',
    svg: '<circle cx="8" cy="7" r="2.5"/><circle cx="16" cy="7" r="2.5"/><path d="M3 17c0-3 2-5 5-5s4 1 4 2c0-1 1-2 4-2s5 2 5 5M2 20h20"/>',
  },
  party: { label: 'Anlass', svg: '<path d="M5 4h14l-7 8zM12 12v7M8 20h8M15 8l4-5"/>' },
  food: {
    label: 'Essen',
    svg: '<path d="M7 3v7M4 3v5a3 3 0 0 0 6 0V3M7 11v10M17 3c-2 1-3 4-3 7v3h3zM17 13v8"/>',
  },
  sport: {
    label: 'Sport',
    svg: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c-4 5-4 13 0 18M12 3c4 5 4 13 0 18"/>',
  },
  trip: {
    label: 'Ausflug',
    svg: '<path d="m2 20 7-13 5 9 2-4 6 8z"/><circle cx="17" cy="6" r="2"/>',
  },
  star: {
    label: 'Stern',
    svg: '<path d="m12 3 2.7 5.7 6.3.8-4.6 4.3 1.2 6.2L12 17l-5.6 3 1.2-6.2L3 9.500l6.300-.8z"/>',
  },
};
