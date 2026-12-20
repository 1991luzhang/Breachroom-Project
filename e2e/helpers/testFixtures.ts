import { test as base, expect } from '@playwright/test';

export interface CapturedBrowserDiagnostic {
  timestamp: string;
  kind: 'console.error' | 'pageerror' | 'http_5xx';
  message: string;
  url?: string;
  status?: number;
}

/**
 * Shared Playwright test fixture that automatically captures browser console errors,
 * uncaught page errors, and unexpected HTTP 5xx responses on every test run and attaches
 * them to the Playwright HTML report & artifact directory whenever a test fails.
 */
export const test = base.extend<{
  browserDiagnostics: CapturedBrowserDiagnostic[];
}>({
  browserDiagnostics: [
    async ({ page }, use, testInfo) => {
      const diagnostics: CapturedBrowserDiagnostic[] = [];

      const onConsole = (msg: import('@playwright/test').ConsoleMessage) => {
        if (msg.type() === 'error') {
          const location = msg.location();
          diagnostics.push({
            timestamp: new Date().toISOString(),
            kind: 'console.error',
            message: msg.text(),
            url: location?.url || page.url(),
          });
        }
      };

      const onPageError = (error: Error) => {
        diagnostics.push({
          timestamp: new Date().toISOString(),
          kind: 'pageerror',
          message: error.stack || error.message || String(error),
          url: page.url(),
        });
      };

      const onResponse = (response: import('@playwright/test').Response) => {
        if (response.status() >= 500) {
          diagnostics.push({
            timestamp: new Date().toISOString(),
            kind: 'http_5xx',
            status: response.status(),
            url: response.url(),
            message: `HTTP ${response.status()} ${response.request().method()} ${response.url()}`,
          });
        }
      };

      page.on('console', onConsole);
      page.on('pageerror', onPageError);
      page.on('response', onResponse);

      await use(diagnostics);

      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      page.off('response', onResponse);

      if (testInfo.status !== testInfo.expectedStatus) {
        const textLines =
          diagnostics.length === 0
            ? ['No browser console errors, uncaught page errors, or HTTP 5xx responses recorded.']
            : diagnostics.map(
                (entry, idx) =>
                  `${idx + 1}. [${entry.timestamp}] [${entry.kind}]${entry.status ? ` (${entry.status})` : ''} ${entry.message}${entry.url ? `\n   URL: ${entry.url}` : ''}`
              );

        await testInfo.attach('browser-console-errors.txt', {
          body: Buffer.from(textLines.join('\n'), 'utf8'),
          contentType: 'text/plain',
        });

        await testInfo.attach('browser-console-errors.json', {
          body: Buffer.from(JSON.stringify(diagnostics, null, 2), 'utf8'),
          contentType: 'application/json',
        });
      }
    },
    { auto: true },
  ],
});

export { expect };
