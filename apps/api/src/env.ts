import { HTTPException } from 'hono/http-exception';

export interface Env {
  DB: D1Database;
  ENVIRONMENT: string;
  PUBLIC_API_URL: string;
  ALLOWED_ORIGINS: string;
  ADMIN_EMAILS?: string;
  /** Fixed code (8 to 12 digits) that only the administrator addresses can sign in with. */
  TEST_CODE?: string;
  /** 32 random bytes, base64. Encrypts health data. Losing it makes that data unreadable. */
  DATA_KEY: string;
  /** Random string that keys the hashes of one-time codes. */
  OTP_KEY: string;
  /** Messages and jobs handled per cron run. 20 fits Workers Free; raise on Workers Paid. */
  TICK_BATCH?: string;
  EMAIL_FROM?: string;
  RESEND_API_KEY?: string;
  RESEND_WEBHOOK_SECRET?: string;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  TWILIO_FROM?: string;
  TELNYX_API_KEY?: string;
  TELNYX_FROM?: string;
  /** Free alternative to Resend that needs no domain. About 500 messages a day. */
  GMAIL_ADDRESS?: string;
  GMAIL_APP_PASSWORD?: string;
  /** Private key (JWK) that signs reminders to the browser app. */
  VAPID_KEY?: string;
  EXPO_ACCESS_TOKEN?: string;
  /** Apps registered with device makers, so people can connect their own account there. */
  OURA_CLIENT_ID?: string;
  OURA_CLIENT_SECRET?: string;
  GOOGLE_HEALTH_CLIENT_ID?: string;
  GOOGLE_HEALTH_CLIENT_SECRET?: string;
  WITHINGS_CLIENT_ID?: string;
  WITHINGS_CLIENT_SECRET?: string;
  /** Google service account (JSON) for messages to the Android app. */
  FIREBASE_ACCOUNT?: string;
}

export const MIN = 60_000;
export const DAY = 86_400_000;
export const isDev = (env: Env) => env.ENVIRONMENT === 'development';
const emails = (list?: string) => (list ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
export const isAdminEmail = (env: Env, email: string) => emails(env.ADMIN_EMAILS).includes(email);
/** Lets the administrator in without email. Shorter codes are ignored because they could be guessed. */
export const usesAdminCode = (env: Env, email: string) => /^\d{8,12}$/.test(env.TEST_CODE ?? '') && isAdminEmail(env, email);
export const uid = () => crypto.randomUUID();

export function fail(status: 400 | 401 | 403 | 404 | 409 | 429 | 500, code: string, message: string): never {
  throw new HTTPException(status, { message, cause: code });
}

type Param = string | number | null;
/** Prepare and bind. Booleans must be converted with `bit` first. */
export const q = (env: Env, sql: string, ...params: Param[]) => env.DB.prepare(sql).bind(...params);
export const all = async <T = any>(env: Env, sql: string, ...params: Param[]) => (await q(env, sql, ...params).all<T>()).results;
export const first = <T = any>(env: Env, sql: string, ...params: Param[]) => q(env, sql, ...params).first<T>();
export const bit = (b: boolean) => (b ? 1 : 0);

/** Build an UPDATE from whitelisted columns. Undefined values are left unchanged. */
export function setClause(values: Record<string, Param | boolean | undefined>): { sql: string; params: Param[] } {
  const entries = Object.entries(values).filter(([, v]) => v !== undefined) as [string, Param | boolean][];
  if (!entries.length) fail(400, 'nothing_to_change', 'Nothing to change.');
  return {
    sql: entries.map(([k]) => `${k} = ?`).join(', '),
    params: entries.map(([, v]) => (typeof v === 'boolean' ? bit(v) : v)),
  };
}
