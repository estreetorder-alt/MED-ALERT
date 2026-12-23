import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      main: './src/index.ts',
      miniflare: {
        compatibilityDate: '2026-12-01',
        d1Databases: ['DB'],
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, 'migrations')),
          ENVIRONMENT: 'development', PUBLIC_API_URL: 'https://api.test', ALLOWED_ORIGINS: 'https://app.test', ADMIN_EMAILS: 'boss@example.com',
          DATA_KEY: 'MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE=', OTP_KEY: 'test-key', TICK_BATCH: '100',
        },
      },
    })),
  ],
  test: { setupFiles: ['./test/setup.ts'] },
});
