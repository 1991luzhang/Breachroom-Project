import { afterEach } from 'vitest';

// Register jest-dom matchers and cleanup only when running in a browser/jsdom environment
if (typeof document !== 'undefined') {
  await import('@testing-library/jest-dom/vitest');
  const { cleanup } = await import('@testing-library/react');
  afterEach(() => {
    cleanup();
  });

  if (typeof window !== 'undefined') {
    window.HTMLElement.prototype.scrollIntoView = () => {};
    window.scrollTo = () => {};
  }
}

