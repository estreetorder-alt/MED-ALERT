import { Hono, type Context, type MiddlewareHandler } from 'hono';
import type { z } from 'zod';
import { sha256 } from './crypto';
import { DAY, fail, first, MIN, q, type Env } from './env';

export type App = { Bindings: Env; Variables: { user: any; deviceId: string } };
export type Ctx = Context<App>;
export const router = () => new Hono<App>();

export async function body<S extends z.ZodType>(c: Ctx, schema: S): Promise<z.output<S>> {
  const raw = await c.req.json().catch(() => fail(400, 'bad_json', 'The request was not valid JSON.'));
  const r = schema.safeParse(raw);
  if (r.success) return r.data;
  const issue = r.error.issues[0]!;
  return fail(400, 'invalid', `${issue.path.join('.') || 'Request'}: ${issue.message}`);
}

/** Without "remember me" a session ends after 12 hours of no use. */
export const sessionLife = (remember: boolean) => (remember ? 90 * DAY : DAY / 2);

export const requireUser: MiddlewareHandler<App> = async (c, next) => {
  const token = c.req.header('authorization')?.replace(/^Bearer /, '');
  if (!token) fail(401, 'signed_out', 'Please sign in.');
  const now = Date.now();
  const hash = await sha256(token);
  const row = await first(c.env,
    `SELECT u.*, s.login_device_id, s.expires_at, s.remember, s.by_code, s.created_at AS session_created_at, d.last_seen_at,
            (SELECT id FROM photos WHERE user_id = u.id AND kind = 'profile') AS photo_id FROM sessions s
       JOIN users u ON u.id = s.user_id JOIN login_devices d ON d.id = s.login_device_id
      WHERE s.token_hash = ? AND s.expires_at > ?`, hash, now);
  if (!row) fail(401, 'signed_out', 'Your session has ended. Please sign in again.');
  if (row.status !== 'active') fail(403, 'suspended', 'This account is suspended. Please contact support.');
  if (now - row.last_seen_at > 5 * MIN) {
    await c.env.DB.batch([
      q(c.env, 'UPDATE login_devices SET last_seen_at = ? WHERE id = ?', now, row.login_device_id),
      q(c.env, 'UPDATE sessions SET expires_at = ? WHERE token_hash = ?', now + sessionLife(!!row.remember), hash),
    ]);
  }
  c.set('user', row);
  c.set('deviceId', row.login_device_id);
  await next();
};
