import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./test/globalSetup.ts'],
    include: ['test/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgres://insurecore:insurecore_dev@localhost:5439/insurecore_test',
      PREMIUM_SERVICE_URL: 'http://127.0.0.1:8011',
      JWT_SECRET: 'test-secret-test-secret-test-secret',
      WEBHOOK_SECRET: 'test-webhook-secret',
      STORAGE_DIR: './.test-storage',
      LOG_LEVEL: 'silent',
      PROVIDER_TIMEOUT_MS: '300',
    },
  },
});
