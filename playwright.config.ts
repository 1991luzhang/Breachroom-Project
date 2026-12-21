import fs from 'fs';
import os from 'os';
import path from 'path';
import { defineConfig, devices } from '@playwright/test';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3000';
const SMOKE_BASE_URL = (
  process.env.PLAYWRIGHT_SMOKE_BASE_URL || 'https://breachroom.ai.studio'
).replace(/\/+$/, '');
const START_SERVER = process.env.PW_START_SERVER === '1';
const USE_BUILT_SERVER = process.env.PW_USE_BUILT_SERVER === '1';

function detectContainerChromium(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  const candidates = [
    '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell',
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

const executablePath = detectContainerChromium();
const sharedChromiumArgs = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
];
const sharedLaunchOptions = {
  ...(executablePath ? { executablePath } : {}),
  args: sharedChromiumArgs,
};

const isolatedDataDir =
  process.env.DATA_DIR || path.join(os.tmpdir(), 'breachroom-playwright-isolated-data');

const workers = process.env.PW_WORKERS
  ? Math.max(1, Number.parseInt(process.env.PW_WORKERS, 10) || 1)
  : process.env.CI
    ? 2
    : 1;

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results/playwright',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  failOnFlakyTests: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers,
  timeout: 60_000,
  expect: {
    timeout: 10_000,
  },
  reporter: process.env.CI
    ? [
        ['github'],
        ['list'],
        ['json', { outputFile: path.join('test-results', 'playwright-results.json') }],
        ['html', { outputFolder: path.join('test-results', 'playwright-html'), open: 'never' }],
      ]
    : [
        ['list'],
        ['json', { outputFile: path.join('test-results', 'playwright-results.json') }],
        ['html', { outputFolder: path.join('test-results', 'playwright-html'), open: 'never' }],
      ],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    launchOptions: sharedLaunchOptions,
  },
  projects: [
    {
      name: 'desktop-chromium',
      testIgnore: ['**/production-smoke.spec.ts'],
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
        launchOptions: sharedLaunchOptions,
      },
    },
    {
      name: 'mobile-chromium',
      testIgnore: ['**/production-smoke.spec.ts'],
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        launchOptions: sharedLaunchOptions,
      },
    },
    {
      name: 'smoke-desktop-chromium',
      testMatch: ['**/production-smoke.spec.ts'],
      use: {
        ...devices['Desktop Chrome'],
        baseURL: SMOKE_BASE_URL,
        viewport: { width: 1440, height: 900 },
        launchOptions: sharedLaunchOptions,
      },
    },
    {
      name: 'smoke-mobile-chromium',
      testMatch: ['**/production-smoke.spec.ts'],
      use: {
        ...devices['Pixel 7'],
        baseURL: SMOKE_BASE_URL,
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        launchOptions: sharedLaunchOptions,
      },
    },
  ],
  ...(START_SERVER
    ? {
        webServer: {
          command: USE_BUILT_SERVER ? 'node dist-server/server.js' : 'npx tsx server.ts',
          url: `${BASE_URL}/api/health`,
          reuseExistingServer: !process.env.CI,
          timeout: 60_000,
          env: {
            ...process.env,
            NODE_ENV: USE_BUILT_SERVER ? 'production' : 'development',
            ALLOW_LOCAL_PERSISTENCE_IN_PRODUCTION: 'true',
            FIRESTORE_ADMIN_ENABLED: 'false',
            GEMINI_API_KEY: '',
            POOL_AUTO_REPLENISH_ENABLED: 'false',
            DATA_DIR: isolatedDataDir,
            RATE_LIMIT_ACADEMY_READ_PER_MIN: '1000',
            RATE_LIMIT_ACADEMY_ACTION_PER_MIN: '600',
            SCENARIO_SEAL_SECRET:
              process.env.SCENARIO_SEAL_SECRET ||
              'e2e-isolated-test-seal-secret-not-for-production',
            ELIGIBILITY_SIGNING_SECRET:
              process.env.ELIGIBILITY_SIGNING_SECRET ||
              'e2e-isolated-test-eligibility-secret-not-for-production',
            PORT: new URL(BASE_URL).port || '3000',
            HOST: '127.0.0.1',
          },
        },
      }
    : {}),
});
