import { APP_NAME, colors as k } from '@medalert/shared';
import { html, raw } from 'hono/html';
import { router, type Ctx } from '../app';
import { all, DAY, first, MIN, q, uid } from '../env';
import { endSos, LOCATION_CURRENT } from '../engine';
import { deliver } from '../notify';
import { loadProfile } from './me';
import { readPhoto } from './photos';
import { latestBattery, livePosition } from './sharing';

/**
 * The page an emergency contact opens from a text or email. No account and no
 * app needed, and it works without JavaScript. It lives on the API so it does
 * not depend on the website being up.
 */
const styles = `
*{box-sizing:border-box}body{margin:0;background:${k.sky};color:${k.text};font:18px/1.5 system-ui,sans-serif}
main{max-width:560px;margin:0 auto;padding:20px}header{background:${k.blueDark};color:#fff;padding:14px 20px;font-weight:700}
h1{font-size:28px;line-height:1.25;margin:8px 0}section{background:#fff;border:1px solid ${k.border};border-radius:14px;padding:18px;margin:14px 0}
h2{font-size:18px;margin:0 0 6px}p{margin:6px 0}.muted{color:${k.textMuted}}
.btn{display:block;width:100%;text-align:center;text-decoration:none;font:700 19px system-ui,sans-serif;padding:17px;margin:10px 0;border-radius:12px;border:2px solid ${k.blue};background:${k.blue};color:#fff;cursor:pointer}
.alt{background:#fff;color:${k.blueDark}}.red{background:${k.red};border-color:${k.red}}.who{display:flex;gap:16px;align-items:center}.who img{flex:none;width:84px;height:84px;border-radius:50%;object-fit:cover}.shots{display:grid;gap:10px}.shots img{width:100%;border-radius:10px;display:block}.done{background:${k.greenSoft};border-color:${k.green};color:${k.green};font-weight:700}
dt{font-weight:700;margin-top:8px}dd{margin:0;white-space:pre-wrap}`;

/** `refresh`: reload every this many seconds, so an open SOS stays current without JavaScript. */
export const page = (c: Ctx, title: string, content: unknown, status: 200 | 404 = 200, refresh = 0) => {
  c.header('cache-control', 'no-store');
  c.header('referrer-policy', 'no-referrer');
  c.header('x-robots-tag', 'noindex');
  c.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  return c.html(html`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
${refresh ? html`<meta http-equiv="refresh" content="${refresh}">` : ''}<title>${title}</title><style>${raw(styles)}</style></head><body><header>${APP_NAME}</header><main>${content}</main></body></html>`, status);
};

export function ago(ms: number): string {
  const m = Math.round(ms / MIN);
  if (m < 1) return 'less than a minute ago';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} hour${h === 1 ? '' : 's'} ago` : `${Math.round(h / 24)} days ago`;
}

const load = (c: Ctx) => first(c.env,
  `SELECT a.*, u.name AS user_name, u.phone AS user_phone, u.time_zone, u.share_location_in_sos,
          c.share_location, c.share_medical, c.share_battery, c.live_until,
          (SELECT id FROM photos WHERE user_id = a.user_id AND kind = 'profile') AS profile_photo, s.trigger_type, s.activated_at, s.ended_at, s.outcome, s.ended_by, s.lat, s.lng, s.accuracy, s.location_at,
          k.status AS checkin_status, k.scheduled_for, k.resolved_at
     FROM alerts a JOIN users u ON u.id = a.user_id LEFT JOIN contacts c ON c.id = a.contact_id
     LEFT JOIN sos_events s ON s.id = a.ref_id LEFT JOIN checkins k ON k.id = a.ref_id
    WHERE a.token = ? AND a.created_at > ?`, c.req.param('token')!, Date.now() - 30 * DAY);

const notFound = (c: Ctx) => page(c, 'Link expired', html`<h1>This link has expired</h1><p>If you are worried about someone, call them. In an emergency call 911.</p>`, 404);

export const responder = router()
  // Link scanners fetch pages but rarely run scripts, so "viewed" is reported by script only.
  .get('/seen.js', (c) => c.body(`fetch(location.pathname.replace(/\\/$/,'')+'/viewed',{method:'POST'}).catch(function(){})`, 200, { 'content-type': 'text/javascript', 'cache-control': 'max-age=86400' }))
  .get('/:token', async (c) => {
    const a = await load(c);
    if (!a) return notFound(c);
    const now = Date.now();
    const sos = a.kind === 'sos';
    const first_ = a.user_name.split(' ')[0];
    const closed = sos ? a.ended_at !== null : a.checkin_status !== 'missed';
    const when = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: a.time_zone }).format(sos ? a.activated_at : a.scheduled_for);
    const others = await all(c.env, 'SELECT contact_name FROM alerts WHERE ref_id = ? AND id <> ? AND responding_at IS NOT NULL', a.ref_id, a.id);
    const action = (name: string, label: string, css = '') => html`<form method="post" action="/r/${a.token}/${name}"><button class="btn ${css}">${label}</button></form>`;
    // During a missed check-in a position shows only if live sharing with this person is already on.
    const live = !sos && !closed && a.live_until > now ? await livePosition(c.env, a.user_id) : null;
    const showLocation = (sos && !closed && a.share_location && a.share_location_in_sos) || !!live;
    const at = live ?? { lat: a.lat, lng: a.lng, accuracy: a.accuracy, at: a.location_at };
    const battery = !closed && a.share_battery ? await latestBattery(c.env, a.user_id) : null;
    const shots = sos && !closed ? await all(c.env, `SELECT id FROM photos WHERE user_id = ? AND kind = 'sos' AND ref_id = ? ORDER BY created_at`, a.user_id, a.ref_id) : [];
    const title = sos ? `${a.user_name} asked for help` : `${a.user_name} missed a check-in`;
    return page(c, sos ? `SOS from ${a.user_name}` : `${a.user_name} missed a check-in`, html`
      ${a.profile_photo && !closed ? html`<div class="who"><img src="/r/${a.token}/photo/${a.profile_photo}" alt="Photo of ${a.user_name}"><h1>${title}</h1></div>` : html`<h1>${title}</h1>`}
      <p class="muted">${sos ? (a.trigger_type === 'fall' ? 'A device reported a possible fall.' : a.trigger_type === 'accessory' ? 'Sent from an emergency button.' : 'Sent by them from the app.')
        : 'They did not answer a scheduled reminder. This does not mean there is an emergency.'} ${when} (their time).</p>
      ${closed
        ? html`<section class="done">${sos ? (a.outcome === 'cancelled' ? `${first_} cancelled this and says it was an accident.` : `Marked resolved by ${a.ended_by}.`)
            : a.checkin_status === 'confirmed_late' ? `${first_} has since answered and says they are okay.` : 'This check-in is closed.'}</section>`
        : html`
          ${a.user_phone ? html`<a class="btn" href="tel:${a.user_phone}">Call ${first_}</a>` : ''}
          ${sos ? html`<a class="btn red" href="tel:911">Call 911</a><p class="muted">${APP_NAME} has not contacted emergency services. If you are not near ${first_}, tell the 911 operator where ${first_} is.</p>` : ''}
          ${others.length ? html`<section class="done">${others.map((o) => o.contact_name).join(', ')} said they are responding.</section>` : ''}
          <section><h2>Let everyone know</h2>
            ${a.responding_at ? html`<p class="done">You said you are responding.</p>` : html`
              ${a.acknowledged_at ? html`<p>You confirmed you saw this.</p>` : action('acknowledge', 'I have seen this', 'alt')}
              ${action('responding', 'I am responding')}`}
            ${sos ? action('resolve', 'They are safe, close this alert', 'alt') : ''}
          </section>
          ${showLocation ? html`<section><h2>Location</h2>${at.lat === null ? html`<p>No location is available.</p>` : html`
            <p><strong>${now - at.at <= LOCATION_CURRENT ? 'Current location' : 'Last known location. They may have moved.'}</strong></p>
            <p>Recorded ${ago(now - at.at)}${at.accuracy === null ? ', accuracy unknown' : `, accurate to about ${Math.round(at.accuracy * 3.281)} feet`}.</p>
            <a class="btn alt" rel="noreferrer" href="https://www.google.com/maps/search/?api=1&query=${at.lat},${at.lng}">Open in Maps</a>`}</section>` : ''}
          ${shots.length ? html`<section><h2>Photos from ${first_}</h2><div class="shots">${shots.map((p) => html`<img src="/r/${a.token}/photo/${p.id}" alt="Photo sent during the SOS">`)}</div></section>` : ''}
          ${battery ? html`<section><h2>Phone battery</h2><p>${battery.level}%${battery.charging ? ', charging' : ''}, ${ago(now - battery.at)}.</p></section>` : ''}
          ${sos && a.share_medical ? html`<section><h2>Medical information</h2><p>${first_} chose to share this with you. Opening it is recorded.</p>${action('medical', 'Show medical information', 'alt')}</section>` : ''}`}
      <script src="/r/seen.js"></script>`, 200, sos && !closed ? 20 : 0);
  })
  /** Only while the alert is open, and only the photos that belong to it. */
  .get('/:token/photo/:id', async (c) => {
    const a = await load(c);
    const open = a && (a.kind === 'sos' ? a.ended_at === null : a.checkin_status === 'missed');
    const data = open ? await readPhoto(c.env, c.req.param('id'), `user_id = ? AND (kind = 'profile' OR (kind = 'sos' AND ref_id = ?))`, a.user_id, a.ref_id) : null;
    if (!data) return c.body(null, 404);
    return c.body(data as Uint8Array<ArrayBuffer>, 200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=600', 'x-content-type-options': 'nosniff' });
  })
  .post('/:token/viewed', async (c) => {
    await q(c.env, 'UPDATE alerts SET viewed_at = ? WHERE token = ? AND viewed_at IS NULL', Date.now(), c.req.param('token')).run();
    return c.body(null, 204);
  })
  .post('/:token/medical', async (c) => {
    const a = await load(c);
    if (!a || a.kind !== 'sos' || a.ended_at !== null || !a.share_medical) return notFound(c);
    await q(c.env, 'INSERT INTO medical_access_log (id, user_id, viewer, reason, at) VALUES (?,?,?,?,?)', uid(), a.user_id, a.contact_name, 'Opened during an SOS', Date.now()).run();
    const p = await loadProfile(c.env, a.user_id);
    const rows: [string, string][] = [['Name', p.fullName], ['Date of birth', p.dateOfBirth], ['Blood group', p.bloodGroup], ['Allergies', p.allergies],
      ['Conditions', p.conditions], ['Emergency instructions', p.emergencyInstructions], ['Doctor', [p.doctorName, p.doctorPhone].filter(Boolean).join(', ')]];
    return page(c, 'Medical information', html`<h1>Medical information</h1><section><dl>${rows.map(([t, v]) => html`<dt>${t}</dt><dd>${v || 'Not provided'}</dd>`)}</dl></section><a class="btn alt" href="/r/${a.token}">Back</a>`);
  })
  .post('/:token/:action{acknowledge|responding|resolve}', async (c) => {
    const a = await load(c);
    if (!a) return notFound(c);
    const now = Date.now();
    const act = c.req.param('action');
    await q(c.env, `UPDATE alerts SET viewed_at = COALESCE(viewed_at, ?1), acknowledged_at = COALESCE(acknowledged_at, ?1)${act === 'responding' ? ', responding_at = COALESCE(responding_at, ?1)' : ''} WHERE id = ?2`, now, a.id).run();
    if (act === 'resolve' && a.kind === 'sos' && a.ended_at === null) {
      await endSos(c.env, a.ref_id, 'resolved', a.contact_name, now);
      c.executionCtx.waitUntil(deliver(c.env, now, a.ref_id));
    }
    return c.redirect(`/r/${a.token}`, 303);
  });
