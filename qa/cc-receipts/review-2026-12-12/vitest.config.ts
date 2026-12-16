import { defineConfig } from 'vitest/config';

// Opt-in review reproductions. Ordinary failing assertions identify open controls.
export default defineConfig({
  test: {
    include: ['qa/cc-receipts/review-2026-12-12/*.test.{ts,tsx}'],
    maxWorkers: 1,
    hookTimeout: 60_000,
    testTimeout: 15_000,
    restoreMocks: true,
    execArgv: process.allowedNodeEnvironmentFlags.has('--experimental-webstorage') ? ['--no-experimental-webstorage'] : []
  }
});
