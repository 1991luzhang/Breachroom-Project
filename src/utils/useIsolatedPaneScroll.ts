import { useCallback, useEffect, useState } from 'react';

function isVerticallyScrollableElement(el: HTMLElement): boolean {
  if (el.tagName === 'TEXTAREA') {
    return el.scrollHeight > el.clientHeight + 1;
  }
  const style = window.getComputedStyle(el);
  const overflowY = style.overflowY;
  return (
    (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') &&
    el.scrollHeight > el.clientHeight + 1
  );
}

function canElementScrollInDirection(el: HTMLElement, deltaY: number): boolean {
  if (deltaY === 0) return false;
  if (el.scrollHeight <= el.clientHeight + 1) return false;
  if (deltaY < 0) {
    return el.scrollTop > 0;
  }
  return Math.ceil(el.scrollTop + el.clientHeight) < el.scrollHeight;
}

function normalizeWheelDeltaY(event: WheelEvent): number {
  if (event.deltaMode === 1) return event.deltaY * 16;
  if (event.deltaMode === 2) {
    return event.deltaY * (typeof window !== 'undefined' ? window.innerHeight || 800 : 800);
  }
  return event.deltaY;
}

/**
 * Isolates mouse-wheel and trackpad vertical scrolling to a side-by-side split pane
 * on desktop viewports (>= minViewportWidth), preventing scroll chaining to `window`
 * so hovering over one pane and scrolling affects only that pane.
 *
 * Uses a callback ref so conditionally rendered panes attach and detach cleanly.
 */
export function useIsolatedPaneScroll<T extends HTMLElement = HTMLDivElement>(
  minViewportWidth = 1024
) {
  const [paneEl, setPaneEl] = useState<T | null>(null);

  const paneRef = useCallback((node: T | null) => {
    setPaneEl(node);
  }, []);

  useEffect(() => {
    if (!paneEl || typeof window === 'undefined') return;

    const handleWheel = (event: WheelEvent) => {
      if (event.defaultPrevented) return;
      if (window.innerWidth < minViewportWidth) return;
      if (event.ctrlKey || event.metaKey) return;
      if (event.deltaY === 0) return;

      const deltaPx = normalizeWheelDeltaY(event);
      if (deltaPx === 0) return;

      const scrollChain: HTMLElement[] = [];
      let cursor: HTMLElement | null =
        event.target instanceof HTMLElement
          ? event.target
          : (event.target as Node | null)?.parentElement ?? null;

      while (cursor) {
        if (cursor === paneEl || isVerticallyScrollableElement(cursor)) {
          scrollChain.push(cursor);
        }
        if (cursor === paneEl) break;
        cursor = cursor.parentElement;
      }

      if (!scrollChain.includes(paneEl)) {
        scrollChain.push(paneEl);
      }

      const activeScrollerIndex = scrollChain.findIndex((el) =>
        canElementScrollInDirection(el, deltaPx)
      );

      if (activeScrollerIndex === -1) {
        event.preventDefault();
        return;
      }

      const activeScroller = scrollChain[activeScrollerIndex];
      const remaining =
        deltaPx < 0
          ? activeScroller.scrollTop
          : Math.max(
              0,
              activeScroller.scrollHeight - activeScroller.clientHeight - activeScroller.scrollTop
            );

      const hasScrollableAncestorInPane = scrollChain
        .slice(activeScrollerIndex + 1)
        .some((ancestor) => canElementScrollInDirection(ancestor, deltaPx));

      if (!hasScrollableAncestorInPane && Math.abs(deltaPx) >= remaining) {
        activeScroller.scrollTop =
          deltaPx < 0
            ? 0
            : Math.max(0, activeScroller.scrollHeight - activeScroller.clientHeight);
        event.preventDefault();
      }
    };

    paneEl.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      paneEl.removeEventListener('wheel', handleWheel);
    };
  }, [paneEl, minViewportWidth]);

  return paneRef;
}
