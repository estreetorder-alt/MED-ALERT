import { body, router } from '../app';
import { hmac, safeEqual, unb64 } from '../crypto';
import { fail, first, MIN, q, uid } from '../env';
import { channelsAvailable, recordProviderStatus } from '../notify';
import * as S from '../schemas';
import { publicKey } from '../webpush';

export const open = router()
  .get('/health', async (c) => {
    await first(c.env, 'SELECT 1');
    return c.json({ ok: true, channels: channelsAvailable(c.env) });
  })
  .get('/push-key', (c) => c.json({ key: c.env.VAPID_KEY ? publicKey(c.env.VAPID_KEY) : null }))
  .post('/support', async (c) => {
    const r = await body(c, S.support);
    const ip = c.req.header('cf-connecting-ip') ?? 'local';
    const now = Date.now();
    if ((await first(c.env, 'SELECT COUNT(*) AS n FROM support_requests WHERE ip = ? AND created_at > ?', ip, now - 60 * MIN)).n >= 5) fail(429, 'slow_down', 'Please try again in an hour.');
    await q(c.env, 'INSERT INTO support_requests (id, name, email, message, ip, created_at, updated_at) VALUES (?,?,?,?,?,?,?)', uid(), r.name, r.email, r.message, ip, now, now).run();
    return c.json({ ok: true }, 201);
  });

export const hooks = router()
  .post('/twilio', async (c) => {
    if (!c.env.TWILIO_AUTH_TOKEN) return c.body(null, 404);
    const form = Object.fromEntries(new URLSearchParams(await c.req.text()));
    const signed = `${c.env.PUBLIC_API_URL}/hooks/twilio` + Object.keys(form).sort().map((k) => k + form[k]).join('');
    if (!safeEqual(await hmac(c.env.TWILIO_AUTH_TOKEN, signed, 'SHA-1'), c.req.header('x-twilio-signature') ?? '')) return c.body(null, 403);
    if (form.MessageStatus === 'delivered') await recordProviderStatus(c.env, form.MessageSid!, 'delivered', null);
    if (form.MessageStatus === 'failed' || form.MessageStatus === 'undelivered') await recordProviderStatus(c.env, form.MessageSid!, 'failed', `Carrier error ${form.ErrorCode ?? 'unknown'}`);
    return c.body(null, 204);
  })
  .post('/resend', async (c) => {
    if (!c.env.RESEND_WEBHOOK_SECRET) return c.body(null, 404);
    const raw = await c.req.text();
    const [id, ts, sig] = ['svix-id', 'svix-timestamp', 'svix-signature'].map((h) => c.req.header(h) ?? '');
    const expected = await hmac(unb64(c.env.RESEND_WEBHOOK_SECRET.replace(/^whsec_/, '')), `${id}.${ts}.${raw}`);
    const valid = Math.abs(Date.now() / 1000 - Number(ts)) < 300 && sig!.split(' ').some((s) => safeEqual(s.replace(/^v1,/, ''), expected));
    if (!valid) return c.body(null, 403);
    const e = JSON.parse(raw);
    if (e.type === 'email.delivered') await recordProviderStatus(c.env, e.data.email_id, 'delivered', null);
    if (e.type === 'email.bounced' || e.type === 'email.failed') await recordProviderStatus(c.env, e.data.email_id, 'failed', e.type);
    return c.body(null, 204);
  });
