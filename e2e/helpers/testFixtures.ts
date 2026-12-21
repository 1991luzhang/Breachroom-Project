import { test as base, expect } from '@playwright/test';

import { ELIGIBILITY_POLICY_VERSION } from '../../shared/eligibility';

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
  autoConfirmEligibility: boolean;
  browserDiagnostics: CapturedBrowserDiagnostic[];
}>({
  autoConfirmEligibility: [true, { option: true }],
  browserDiagnostics: [
    async ({ page, request, autoConfirmEligibility }, use, testInfo) => {
      if (autoConfirmEligibility) {
        // Confirm guest 18+ eligibility through the real backend endpoint on both the
        // browser page context and the standalone API request fixture.
        try {
          await request.post('/api/eligibility/confirm', {
            data: { confirmed: true, policyVersion: ELIGIBILITY_POLICY_VERSION },
          });
          const confirmRes = await page.request.post('/api/eligibility/confirm', {
            data: { confirmed: true, policyVersion: ELIGIBILITY_POLICY_VERSION },
          });
          if (confirmRes.ok()) {
            const body = (await confirmRes.json()) as { token?: string };
            if (body?.token) {
              const token = body.token;
              await page.addInitScript((tok: string) => {
                try {
                  window.localStorage.setItem('breachroom_eligibility_token_v1:guest', tok);
                } catch {
                  // ignore storage errors
                }
              }, token);
            }
          }
        } catch {
          // If server is not started or smoke test targets remote URL, continue gracefully
        }
      }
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
