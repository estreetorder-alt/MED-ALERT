import { APP_NAME } from '@medalert/shared';
import { html } from 'hono/html';
import { router, type Ctx } from '../app';
import { CLOUDS, isCloud, syncCloud, tokensForCode, type Tokens } from '../cloud';
import { randomToken, seal, sha256 } from '../crypto';
import { all, first, q, uid } from '../env';
import { page } from './responder';

/**
 * Where a maker's website sends the person back to. This browser may not be
 * signed in to MED ALERT, and somebody could send their own sign-in link to
 * someone else. So the page names the account the readings will go to, and
 * nothing is connected until the button on it is pressed.
 */
const failed = (c: Ctx) => page(c, 'Not connected', html`<h1>Not connected</h1><p>Nothing was changed. Please go back to ${APP_NAME} and try again.</p>`, 404);
const hide = (email: string | null) => (email ? email.replace(/^(.).*(@.*)$/, '$1•••$2') : 'no email address');

export const connect = router()
  .get('/:kind', async (c) => {
    const kind = c.req.param('kind');
    const { state, code } = c.req.query();
    if (!isCloud(kind) || !state || !code) return failed(c);
    // Taken in one step, so a link works once.
    const s = await first(c.env, 'UPDATE cloud_signins SET confirm_hash = ? WHERE state_hash = ? AND kind = ? AND expires_at > ? AND confirm_hash IS NULL RETURNING *', 'busy:' + uid(), await sha256(state), kind, Date.now());
    if (!s) return failed(c);
    let tokens: Tokens;
    try { tokens = await tokensForCode(c.env, kind, code); } catch (e) { console.error('sign-in', kind, (e as Error).message); return failed(c); }
    const confirm = randomToken();
    await q(c.env, 'UPDATE cloud_signins SET confirm_hash = ?, tokens_enc = ? WHERE state_hash = ?', await sha256(confirm), await seal(c.env, s.user_id, tokens), s.state_hash).run();
    const user = await first(c.env, 'SELECT name, email FROM users WHERE id = ?', s.user_id);
    const { name } = CLOUDS[kind];
    return page(c, `Connect ${name}`, html`<h1>Connect ${name}?</h1>
      <section><p>Your ${name} readings will be added to this ${APP_NAME} account:</p><p><strong>${user.name || 'No name yet'}</strong><br>${hide(user.email)}</p>
      <p>If this is not your account, close this page.</p></section>
      <form method="post" action="/connect/${kind}"><input type="hidden" name="confirm" value="${confirm}"><button class="btn">Yes, connect</button></form>`);
  })
  .post('/:kind', async (c) => {
    const kind = c.req.param('kind');
    const confirm = new URLSearchParams(await c.req.text()).get('confirm');
    if (!isCloud(kind) || !confirm) return failed(c);
    const now = Date.now();
    const s = await first(c.env, 'DELETE FROM cloud_signins WHERE confirm_hash = ? AND kind = ? AND expires_at > ? RETURNING *', await sha256(confirm), kind, now);
    if (!s) return failed(c);
    const { name } = CLOUDS[kind];
    const old = (await all(c.env, 'SELECT device_id FROM cloud_accounts WHERE user_id = ? AND kind = ?', s.user_id, kind))[0];
    const deviceId = old?.device_id ?? uid();
    await c.env.DB.batch([
      ...(old ? [] : [q(c.env, 'INSERT INTO health_devices (id, user_id, model_id, name, created_at) VALUES (?,?,?,?,?)', deviceId, s.user_id, s.model_id, name, now)]),
      q(c.env, 'INSERT INTO cloud_accounts (device_id, user_id, kind, tokens_enc, next_sync_at) VALUES (?,?,?,?,?) ON CONFLICT (device_id) DO UPDATE SET tokens_enc = excluded.tokens_enc, next_sync_at = excluded.next_sync_at', deviceId, s.user_id, kind, s.tokens_enc, now),
      q(c.env, 'UPDATE health_devices SET connected = 1, last_error = NULL WHERE id = ?', deviceId),
    ]);
    c.executionCtx.waitUntil(syncCloud(c.env, deviceId, now));
    return page(c, 'Connected', html`<h1>${name} is connected</h1><section class="done">New readings will appear under Health Readings.</section><p>You can close this page and go back to ${APP_NAME}.</p>`);
  });
