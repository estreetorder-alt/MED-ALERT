import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { router } from './app';
import { syncDue } from './cloud';
import { tick } from './engine';
import type { Env } from './env';
import { withProviders } from './providers';
import { admin } from './routes/admin';
import { auth } from './routes/auth';
import { circle } from './routes/circle';
import { connect } from './routes/connect';
import { devices, measurements } from './routes/devices';
import { link } from './routes/link';
import { me } from './routes/me';
import { medications } from './routes/medications';
import { hooks, open } from './routes/public';
import { photos } from './routes/photos';
import { responder } from './routes/responder';
import { checkins, sos } from './routes/safety';
import { sharing } from './routes/sharing';

const app = router();
app.use(secureHeaders());
app.use('/v1/*', cors({
  origin: (origin, c) => ((c.env as Env).ALLOWED_ORIGINS.split(',').includes(origin) ? origin : null),
  allowHeaders: ['authorization', 'content-type'], allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], maxAge: 86400,
}));
app.use('/v1/*', async (c, next) => {
  await next();
  c.header('cache-control', 'no-store');
});
app.onError((e, c) => {
  if (e instanceof HTTPException) return c.json({ error: { code: String(e.cause ?? 'error'), message: e.message } }, e.status);
  console.error(e);
  return c.json({ error: { code: 'server_error', message: 'Something went wrong on our side. Please try again.' } }, 500);
});
app.notFound((c) => c.json({ error: { code: 'not_found', message: 'Not found.' } }, 404));

app.route('/v1', open);
app.route('/v1/auth', auth);
app.route('/v1/me', me);
app.route('/v1/checkins', checkins);
app.route('/v1/sos', sos);
app.route('/v1/medications', medications);
app.route('/v1/devices', devices);
app.route('/v1/measurements', measurements);
app.route('/v1/circle', circle);
app.route('/v1/sharing', sharing);
app.route('/v1/photos', photos);
app.route('/v1/admin', admin);
app.route('/hooks', hooks);
app.route('/r', responder);
app.route('/d', link);
app.route('/connect', connect);

/** Must match wrangler.jsonc. */
const SYNC_CRON = '*/2 * * * *';

export default {
  fetch: async (request, env, ctx) => app.fetch(request, await withProviders(env), ctx),
  scheduled: (event, env, ctx) => ctx.waitUntil(withProviders(env).then((e) => (event.cron === SYNC_CRON ? syncDue : tick)(e, event.scheduledTime))),
} satisfies ExportedHandler<Env>;
