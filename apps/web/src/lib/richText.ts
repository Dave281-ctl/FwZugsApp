export interface Part {
  kind: 'text' | 'link' | 'mention';
  text: string;
  href?: string;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Splits a message into text, links and mentions. Rendered as text, never as HTML. */
export function parts(text: string, mentionNames: string[]): Part[] {
  const names = mentionNames.map((n) => escape(`@${n}`));
  const pattern = new RegExp(['https?://[^\\s<>"]+', ...names].join('|'), 'g');
  const result: Part[] = [];
  let end = 0;
  const push = (t: string) => t && result.push({ kind: 'text', text: t });
  for (const m of text.matchAll(pattern)) {
    let found = m[0];
    // Punctuation after a link belongs to the sentence
    if (!found.startsWith('@')) found = found.replace(/[.,;:!?)\]]+$/, '');
    push(text.slice(end, m.index));
    result.push(
      found.startsWith('@')
        ? { kind: 'mention', text: found }
        : { kind: 'link', text: found, href: found },
    );
    end = m.index + found.length;
  }
  push(text.slice(end));
  return result;
}
