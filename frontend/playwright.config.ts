import { defineConfig, devices, type ReporterDescription } from '@playwright/test'

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5173'
const jsonOutputFile = process.env.PLAYWRIGHT_JSON_OUTPUT

const reporter: ReporterDescription[] = [
  ['list'],
  ['html', { open: 'never', outputFolder: 'playwright-report' }],
]

if (jsonOutputFile) {
  reporter.push(['json', { outputFile: jsonOutputFile }])
}

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.test.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: {
    timeout: 10_000,
  },
  outputDir: 'test-results',
  reporter,
  use: {
    baseURL,
    locale: 'zh-CN',
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      testIgnore: ['**/mobile-*.test.ts'],
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: 'mobile',
      testMatch: ['**/mobile-*.test.ts'],
      use: {
        ...devices['Pixel 5'],
      },
    },
  ],
})
