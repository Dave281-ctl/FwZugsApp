/**
 * Plan 5.2: title as large as possible on one line, between min and max.
 * Longer titles are cut with «…» by CSS.
 */
export function fitText({ min, max }: { min: number; max: number }) {
  return (node: HTMLElement) => {
    const fit = () => {
      node.style.fontSize = `${max}px`;
      const { clientWidth, scrollWidth } = node;
      if (scrollWidth > clientWidth && clientWidth > 0) {
        const size = Math.max(min, Math.floor((max * clientWidth) / scrollWidth));
        node.style.fontSize = `${size}px`;
      }
    };
    // Reacts to the width only; changing the font size must not trigger it again
    let width = -1;
    const observer = new ResizeObserver(() => {
      if (node.clientWidth === width) return;
      width = node.clientWidth;
      fit();
    });
    observer.observe(node);
    return () => observer.disconnect();
  };
}
