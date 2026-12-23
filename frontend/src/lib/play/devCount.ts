/*
 * Development only: counts how often a part of the table renders, so a browser test can say what a hover or a log
 * line costs (window.__playRenders). Does nothing in a production build or outside a browser.
 */
export function countRender(name: string): void {
  if (process.env.NODE_ENV === "production" || typeof window === "undefined") return;
  const host = window as unknown as { __playRenders?: Record<string, number> };
  const counts = (host.__playRenders ??= {});
  counts[name] = (counts[name] ?? 0) + 1;
}
