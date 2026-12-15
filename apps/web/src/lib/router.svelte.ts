/** Minimal router on top of the History API. */
export const route = $state({ path: location.pathname, depth: 0 });

export function navigate(to: string, { replace = false } = {}) {
  if (to === route.path) return;
  if (replace) {
    history.replaceState({ depth: route.depth }, '', to);
  } else {
    route.depth += 1;
    history.pushState({ depth: route.depth }, '', to);
  }
  route.path = to;
  window.scrollTo(0, 0);
}

/** Back to where you came from, or to the fallback (e.g. after opening a link directly). */
export function goBack(fallback: string) {
  if (route.depth > 0) history.back();
  else navigate(fallback, { replace: true });
}

export function match<K extends string = string>(
  pattern: string,
  path = route.path,
): Record<K, string> | null {
  const p = pattern.split('/').filter(Boolean);
  const s = path.split('/').filter(Boolean);
  if (p.length !== s.length) return null;
  const params: Record<string, string> = {};
  for (const [i, part] of p.entries()) {
    const seg = s[i] ?? '';
    if (part.startsWith(':')) params[part.slice(1)] = decodeURIComponent(seg);
    else if (part !== seg) return null;
  }
  return params as Record<K, string>;
}

export function startRouter() {
  history.replaceState({ depth: 0 }, '', location.pathname + location.search);
  window.addEventListener('popstate', (e) => {
    route.path = location.pathname;
    route.depth = (e.state as { depth?: number } | null)?.depth ?? 0;
  });
  // Internal links are handled without a page load
  document.addEventListener('click', (e) => {
    const a = (e.target as Element | null)?.closest('a');
    if (!a || a.target || a.hasAttribute('download')) return;
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const href = a.getAttribute('href');
    if (!href?.startsWith('/') || href.startsWith('//') || href.startsWith('/api/')) return;
    e.preventDefault();
    navigate(href);
  });
}
