import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach } from 'vitest';

beforeEach(async () => {
  const e = env as any;
  await applyD1Migrations(e.DB, e.TEST_MIGRATIONS);
  // Start every test from an empty account list; everything personal cascades from it.
  await e.DB.batch(['users', 'otp_codes', 'support_requests', 'audit_log'].map((t) => e.DB.prepare(`DELETE FROM ${t}`)));
});
