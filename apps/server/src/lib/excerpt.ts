const BEFORE = 50;
const LENGTH = 220;

/** Like public.fw_norm in the database, but remembers where each character came from. */
function fold(text: string) {
  let folded = '';
  const at: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = (text[i] as string).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
    // «ue» counts as «u», as in fw_norm
    if (c === 'e' && /[aou]/.test(folded.at(-1) ?? '')) continue;
    for (const ch of c === 'ß' ? 'ss' : c) {
      folded += ch;
      at.push(i);
    }
  }
  return { folded, at };
}

/** The part of a long text around the first word that is found in it. */
export function excerpt(text: string, words: string[]): string {
  const { folded, at } = fold(text);
  const hits = words
    .map((w) => folded.indexOf(fold(w).folded))
    .filter((i) => i >= 0)
    .map((i) => at[i] ?? 0);
  const hit = hits.length > 0 ? Math.min(...hits) : 0;
  const start = hit > BEFORE ? text.indexOf(' ', hit - BEFORE) + 1 : 0;
  // A very long word without spaces must not push the hit out of the excerpt
  const from = start > hit ? hit : start;
  const part = text
    .slice(from, from + LENGTH)
    .replace(/\s+/g, ' ')
    .trim();
  return `${from > 0 ? '… ' : ''}${part}${from + LENGTH < text.length ? ' …' : ''}`;
}
