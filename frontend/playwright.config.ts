import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'
const chrome =
  process.env.PLAYWRIGHT_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
export default defineConfig({
  testDir: './test',
  workers: 1,
  fullyParallel: false,
  timeout: 60000,
  use: {
    headless: true,
    viewport: { width: 1440, height: 1000 },
    actionTimeout: 10000,
    launchOptions: existsSync(chrome) ? { executablePath: chrome } : {},
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  reporter: 'list',
})
