function resetElementScrollImmediate(el: HTMLElement): void {
  if (el.scrollTop === 0 && el.scrollLeft === 0) return;

  if (typeof el.scrollTo === 'function') {
    try {
      el.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    } catch {
      // Fallback to direct scrollTop/scrollLeft assignment below
    }
  }

  if (el.scrollTop !== 0 || el.scrollLeft !== 0) {
    const prevBehavior = el.style.scrollBehavior;
    el.style.scrollBehavior = 'auto';
    el.scrollTop = 0;
    el.scrollLeft = 0;
    el.style.scrollBehavior = prevBehavior;
  }
}

/**
 * Immediately scrolls the window and any internal scrollable containers inside `<main>`
 * (or the provided root element) to the top without smooth animation.
 */
export function scrollToPageTopImmediate(root?: HTMLElement | null): void {
  if (typeof window === 'undefined') return;

  if (typeof window.scrollTo === 'function') {
    try {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    } catch {
      window.scrollTo(0, 0);
    }
  }

  if (typeof document !== 'undefined') {
    const html = document.documentElement;
    const body = document.body;
    if (html && (html.scrollTop !== 0 || html.scrollLeft !== 0)) {
      const prevBehavior = html.style.scrollBehavior;
      html.style.scrollBehavior = 'auto';
      html.scrollTop = 0;
      html.scrollLeft = 0;
      html.style.scrollBehavior = prevBehavior;
    }
    if (body && (body.scrollTop !== 0 || body.scrollLeft !== 0)) {
      const prevBehavior = body.style.scrollBehavior;
      body.style.scrollBehavior = 'auto';
      body.scrollTop = 0;
      body.scrollLeft = 0;
      body.style.scrollBehavior = prevBehavior;
    }
  }

  const scopeRoot =
    root ?? (typeof document !== 'undefined' ? document.querySelector('main') : null);
  if (scopeRoot) {
    resetElementScrollImmediate(scopeRoot);
    const scrollables = scopeRoot.querySelectorAll<HTMLElement>(
      '[data-scroll-container], [data-testid$="-scroll-pane"], .overflow-y-auto, .overflow-auto, [class*="overflow-y-auto"], [class*="overflow-auto"]'
    );
    for (const el of scrollables) {
      resetElementScrollImmediate(el);
    }
  }
}
