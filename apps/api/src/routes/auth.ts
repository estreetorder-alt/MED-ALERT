import type { LoginDevice } from '@medalert/shared';
import { body, requireUser, router, sessionLife, type Ctx } from '../app';
import { checkPassword, hashPassword, hmac, randomCode, randomToken, safeEqual, sha256 } from '../crypto';
import { all, bit, DAY, fail, first, isAdminEmail, isDev, MIN, q, setClause, uid, usesAdminCode } from '../env';
import { channelsAvailable, deliver, queue, sendEmail, sendSms, usesGmail } from '../notify';
import * as S from '../schemas';
import { recordBattery } from './sharing';

export const MAX_DEVICES = 5;
const ip = (c: Ctx) => c.req.header('cf-connecting-ip') ?? 'local';

export const deviceDto = (d: any, currentId: string): LoginDevice => ({
  id: d.id, name: d.name, platform: d.platform, lastSeenAt: d.last_seen_at, createdAt: d.created_at, current: d.id === currentId,
  notificationsAllowed: d.notifications_allowed === null ? null : !!d.notifications_allowed,
});

interface SignIn { installId: string; deviceName: string; platform: string; replaceDeviceId?: string; remember: boolean }

/** Send a one-time code, or tell the administrator to use the fixed one kept in the server settings. */
async function sendNewCode(c: Ctx, destination: string) {
  const isEmail = destination.includes('@');
  const fixed = usesAdminCode(c.env, destination);
  if (!fixed && !channelsAvailable(c.env)[isEmail ? 'email' : 'sms']) {
    fail(400, 'channel_unavailable', isEmail ? 'We cannot send emails yet.' : 'We cannot send text messages yet. Please use your email address.');
  }
  const now = Date.now();
  const recent = await first(c.env,
    `SELECT SUM(destination = ?) AS mine, SUM(ip = ?) AS from_ip, MAX(CASE WHEN destination = ? THEN created_at END) AS last
       FROM otp_codes WHERE created_at > ? AND (destination = ? OR ip = ?)`,
    destination, ip(c), destination, now - 60 * MIN, destination, ip(c));
  if ((recent?.last ?? 0) > now - 30_000) fail(429, 'slow_down', 'Please wait 30 seconds before asking for another code.');
  if ((recent?.mine ?? 0) >= 5 || (recent?.from_ip ?? 0) >= 20) fail(429, 'slow_down', 'Too many codes requested. Please try again in an hour.');
  // Gmail stops at about 500 messages a day. Some are kept back for alerts.
  if (isEmail && !fixed && usesGmail(c.env)
    && (await first(c.env, 'SELECT COUNT(*) AS n FROM otp_codes WHERE created_at > ?', now - DAY)).n >= 300) {
    fail(429, 'busy', 'Too many people are signing in today. Please try again tomorrow.');
  }
  const code = fixed ? c.env.TEST_CODE! : randomCode();
  await storeCode(c, destination, code, now + 10 * MIN, now);
  if (fixed) return { sent: true, fixedCode: true };
  if (!await sendCode(c, destination, code, isEmail)) fail(500, 'send_failed', 'We could not send the code. Please try again.');
  return { sent: true, ...(isDev(c.env) ? { devCode: code } : {}) };
}
export async function storeCode(c: Ctx, destination: string, code: string, expires: number, now: number) {
  const id = uid();
  await q(c.env, 'INSERT INTO otp_codes (id, destination, code_hash, ip, created_at, expires_at) VALUES (?,?,?,?,?,?)',
    id, destination, await hmac(c.env.OTP_KEY, `${id}:${code}`), ip(c), now, expires).run();
}

/** Check a code without using it up. Returns the function that does. */
async function checkCode(c: Ctx, destination: string, code: string, now: number) {
  // Count the attempt before comparing, so parallel guesses cannot exceed the limit.
  const otp = await first(c.env,
    `UPDATE otp_codes SET attempts = attempts + 1
      WHERE id = (SELECT id FROM otp_codes WHERE destination = ? ORDER BY created_at DESC LIMIT 1)
        AND consumed_at IS NULL AND expires_at > ? AND attempts < 8 RETURNING *`, destination, now);
  if (!otp || !safeEqual(otp.code_hash, await hmac(c.env.OTP_KEY, `${otp.id}:${code}`))) {
    fail(400, 'wrong_code', 'That code is not right or has expired. Check it, or ask for a new one.');
  }
  return async () => {
    const used = await q(c.env, 'UPDATE otp_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL', now, otp.id).run();
    if (!used.meta.changes) fail(400, 'wrong_code', 'That code was already used. Ask for a new one.');
  };
}

/** Sign in on this phone or browser, or return the list to choose from when five are already in use. */
async function startSession(c: Ctx, user: any, r: SignIn, now: number, opts: { byCode: boolean; commit?: () => Promise<void> }) {
  if (user.status === 'suspended') fail(403, 'suspended', 'This account is suspended. Please contact support.');
  const devices = await all(c.env, 'SELECT * FROM login_devices WHERE user_id = ? ORDER BY last_seen_at DESC', user.id);
  const known = devices.find((d) => d.install_id === r.installId);
  const replace = devices.find((d) => d.id === r.replaceDeviceId);
  // A code stays valid here, so the person can pick a device to remove and continue.
  if (!known && !replace && devices.length >= MAX_DEVICES) return { deviceLimit: true, devices: devices.map((d) => deviceDto(d, '')) };
  await opts.commit?.();
  const deviceId = known?.id ?? uid();
  const token = randomToken();
  await c.env.DB.batch([
    ...(replace && !known ? [q(c.env, 'DELETE FROM login_devices WHERE id = ? AND user_id = ?', replace.id, user.id)] : []),
    q(c.env, `INSERT INTO login_devices (id, user_id, install_id, name, platform, last_seen_at, created_at) VALUES (?,?,?,?,?,?,?)
              ON CONFLICT (user_id, install_id) DO UPDATE SET name = excluded.name, last_seen_at = excluded.last_seen_at`,
      deviceId, user.id, r.installId, r.deviceName, r.platform, now, now),
    q(c.env, 'DELETE FROM sessions WHERE login_device_id = ?', deviceId),
    q(c.env, 'INSERT INTO sessions (token_hash, user_id, login_device_id, created_at, expires_at, remember, by_code) VALUES (?,?,?,?,?,?,?)',
      await sha256(token), user.id, deviceId, now, now + sessionLife(r.remember), bit(r.remember), bit(opts.byCode)),
  ]);
  if (!known && devices.length) c.executionCtx.waitUntil(alertNewDevice(c, user, r.deviceName, deviceId, now));
  return { token, isNew: !user.name, hasPassword: !!user.password_hash };
}

export const auth = router()
  .post('/sign-up', async (c) => {
    const r = await body(c, S.signUp);
    const now = Date.now();
    if (await first(c.env, 'SELECT 1 FROM users WHERE email = ?', r.email)) fail(409, 'exists', 'There is already an account with this email. Please sign in instead.');
    // Otherwise anyone who knew the address could make themselves the administrator.
    if (isAdminEmail(c.env, r.email) && !r.code) fail(409, 'use_code', 'This is the administrator address. Choose Forgot password, enter your code, and set a password there.');
    let verified = false;
    let use: (() => Promise<void>) | undefined;
    if (channelsAvailable(c.env).email && !isDev(c.env)) {
      if (!r.code) return c.json({ needCode: true, ...await sendNewCode(c, r.email) });
      use = await checkCode(c, r.email, r.code, now);
      verified = true;
    }
    await limitAttempts(c, `new:${ip(c)}`, now, 20, 60);
    await use?.();
    await q(c.env, 'INSERT OR IGNORE INTO users (id, email, name, password_hash, email_verified, time_zone, created_at) VALUES (?,?,?,?,?,?,?)',
      uid(), r.email, r.name, await hashPassword(c.env, r.password), bit(verified), r.timeZone ?? 'America/New_York', now).run();
    const user = await first(c.env, 'SELECT * FROM users WHERE email = ?', r.email);
    // Two sign-ups at the same moment: only the one whose password was stored may continue.
    if (!await checkPassword(c.env, r.password, user.password_hash)) fail(409, 'exists', 'There is already an account with this email. Please sign in instead.');
    return c.json(await startSession(c, user, r, now, { byCode: false }), 201);
  })

  .post('/sign-in', async (c) => {
    const r = await body(c, S.signIn);
    const now = Date.now();
    const key = `${r.email}|${ip(c)}`;
    await limitAttempts(c, key, now, 8, 15);
    const user = await first(c.env, 'SELECT * FROM users WHERE email = ?', r.email);
    if (!await checkPassword(c.env, r.password, user?.password_hash ?? null)) {
      fail(401, 'wrong_password', 'That email or password is not right. If you do not remember it, choose Forgot password.');
    }
    await q(c.env, 'DELETE FROM password_attempts WHERE email = ?', key).run();
    return c.json(await startSession(c, user, r, now, { byCode: false }));
  })

  .post('/code', async (c) => c.json(await sendNewCode(c, (await body(c, S.destination)).destination)))

  .post('/verify', async (c) => {
    const r = await body(c, S.verify);
    const now = Date.now();
    const use = await checkCode(c, r.destination, r.code, now);
    const column = r.destination.includes('@') ? 'email' : 'phone';
    await q(c.env, `INSERT OR IGNORE INTO users (id, ${column}, time_zone, created_at) VALUES (?,?,?,?)`, uid(), r.destination, r.timeZone ?? 'America/New_York', now).run();
    const user = await first(c.env, `SELECT * FROM users WHERE ${column} = ?`, r.destination);
    if (column === 'email' && isAdminEmail(c.env, r.destination) && user.role !== 'admin') {
      await q(c.env, `UPDATE users SET role = 'admin' WHERE id = ?`, user.id).run();
    }
    return c.json(await startSession(c, user, r, now, { byCode: true, commit: use }));
  })

  /** Needs the old password, unless the person has just signed in with a code. */
  .put('/password', requireUser, async (c) => {
    const r = await body(c, S.newPassword);
    const user = c.get('user');
    await confirmPassword(c, r.current);
    await c.env.DB.batch([
      q(c.env, 'UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(c.env, r.password), user.id),
      // Whoever knew the old password is signed out everywhere else.
      q(c.env, 'DELETE FROM sessions WHERE user_id = ? AND login_device_id <> ?', user.id, c.get('deviceId')),
      q(c.env, 'UPDATE sessions SET by_code = 0 WHERE user_id = ?', user.id),
    ]);
    return c.json({ ok: true });
  })

  .post('/sign-out', requireUser, async (c) => {
    await q(c.env, 'DELETE FROM login_devices WHERE id = ?', c.get('deviceId')).run();
    return c.json({ ok: true });
  })
  .get('/devices', requireUser, async (c) =>
    c.json((await all(c.env, 'SELECT * FROM login_devices WHERE user_id = ? ORDER BY last_seen_at DESC', c.get('user').id)).map((d) => deviceDto(d, c.get('deviceId')))))
  .delete('/devices/:id', requireUser, async (c) => {
    // Sessions go with the device, so the removed phone is signed out at once.
    const r = await q(c.env, 'DELETE FROM login_devices WHERE id = ? AND user_id = ?', c.req.param('id')!, c.get('user').id).run();
    if (!r.meta.changes) fail(404, 'not_found', 'That device was already removed.');
    return c.json({ ok: true });
  })
  .post('/heartbeat', requireUser, async (c) => {
    const h = await body(c, S.heartbeat);
    const now = Date.now();
    const set = setClause({
      push_token: h.pushToken, notifications_allowed: h.notificationsAllowed,
      local_reminders_until: h.localRemindersUntil, last_seen_at: now,
    });
    await c.env.DB.batch([
      // A push token belongs to one signed-in person at a time.
      ...(h.pushToken ? [q(c.env, 'UPDATE login_devices SET push_token = NULL WHERE push_token = ? AND id <> ?', h.pushToken, c.get('deviceId'))] : []),
      q(c.env, `UPDATE login_devices SET ${set.sql} WHERE id = ?`, ...set.params, c.get('deviceId')),
    ]);
    if (typeof h.battery === 'number') await recordBattery(c.env, c.get('user'), c.get('deviceId'), { battery: h.battery, charging: !!h.charging }, now);
    return c.json({ ok: true });
  });

/** Ask for the password again before something sensitive. A code entered in the last 30 minutes counts too. */
export async function confirmPassword(c: Ctx, password = '') {
  const user = c.get('user');
  const now = Date.now();
  if (user.by_code && now - user.session_created_at < 30 * MIN) return;
  await limitAttempts(c, `confirm:${user.id}`, now, 8, 15);
  if (!await checkPassword(c.env, password, user.password_hash)) {
    fail(400, 'wrong_password', user.password_hash ? 'Your current password is not right.' : 'Sign out, choose Forgot password, and set a password there.');
  }
}

/** Slow down guessing. Every try counts, so tries sent in parallel cannot slip through. */
export async function limitAttempts(c: Ctx, key: string, now: number, max: number, minutes: number) {
  await q(c.env, 'INSERT INTO password_attempts (email, ip, at) VALUES (?,?,?)', key, ip(c), now).run();
  const n = await first(c.env, 'SELECT SUM(email = ?1) AS mine, SUM(ip = ?2) AS from_ip FROM password_attempts WHERE at > ?3 AND (email = ?1 OR ip = ?2)', key, ip(c), now - minutes * MIN);
  if (n.mine > max || n.from_ip > 60) fail(429, 'slow_down', `Too many tries. Please wait ${minutes} minutes, then try again.`);
}

async function sendCode(c: Ctx, to: string, code: string, isEmail: boolean): Promise<boolean> {
  const env = c.env;
  if (isDev(env)) return true;
  const text = `Your MED ALERT code is ${code}. It works for 10 minutes. We will never ask you for this code.`;
  const r = isEmail
    ? await sendEmail(env, { id: uid(), to, subject: `${code} is your MED ALERT code`, text })
    : await sendSms(env, { to, text });
  if (r.status === 'failed') console.error('code not sent', r.error);
  return r.status === 'sent';
}

async function alertNewDevice(c: Ctx, user: any, deviceName: string, deviceId: string, now: number) {
  const others = await all(c.env, 'SELECT id, push_token FROM login_devices WHERE user_id = ? AND id <> ? AND push_token IS NOT NULL', user.id, deviceId);
  const m = {
    userId: user.id, kind: 'security', refId: deviceId, title: 'New sign-in to your account',
    body: `Your account was just used to sign in on ${deviceName}. If this was not you, open Settings and remove that device.`,
  };
  const statements = others.map((d) => queue(c.env, now, { ...m, channel: 'push', target: d.push_token, dedupeKey: `signin:${deviceId}:${now}:${d.id}` }));
  if (user.email) statements.push(queue(c.env, now, { ...m, channel: 'email', target: user.email, dedupeKey: `signin:${deviceId}:${now}:email` }));
  if (statements.length) await c.env.DB.batch(statements);
  await deliver(c.env, now, deviceId);
}
