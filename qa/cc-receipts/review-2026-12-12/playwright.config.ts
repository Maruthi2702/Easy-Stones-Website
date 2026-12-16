import { defineConfig } from 'playwright/test';
import base from '../../../playwright.config.ts';

export default defineConfig({
  ...base,
  testDir: '.',
  testMatch: 'browser.spec.ts',
  workers: 1,
  reporter: [['list'], ['json', { outputFile: '/tmp/cc-review-current-browser.json' }]]
});
