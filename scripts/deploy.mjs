/**
 * Puts everything on one Cloudflare account: database, API, website, browser
 * app and staff dashboard. Safe to run again; it updates what is there.
 *
 * Needs CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and ADMIN_EMAILS.
 * Also TEST_CODE, the administrator's fixed sign-in code, until email is connected.
 * Email and text providers are connected in the staff dashboard, not here.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes, webcrypto } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const env = process.env;
for (const k of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'ADMIN_EMAILS']) if (!env[k]) throw new Error(`${k} is missing`);
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], ...opts });
const show = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });
const API_DIR = 'apps/api';
const CONFIG = 'wrangler.deploy.jsonc';

if (env.TEST_CODE && !/^\d{8,12}$/.test(env.TEST_CODE)) throw new Error('TEST_CODE must be 8 to 12 digits.');

const account = `${env.CLOUDFLARE_API_BASE_URL ?? 'https://api.cloudflare.com/client/v4'}/accounts/${env.CLOUDFLARE_ACCOUNT_ID}`;
async function cloudflare(path, method = 'GET', body) {
  const call = () => fetch(account + path, { method, headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  // The uploads block this process for minutes, so a kept-open connection may be dead by the next call.
  const r = await call().catch(call);
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Cloudflare refused ${method} ${path} (${r.status}: ${json.errors?.[0]?.message ?? 'no reason given'}). Check CLOUDFLARE_ACCOUNT_ID, and that the token may edit Workers Scripts and D1.`);
  return json.result;
}
const subdomain = (await cloudflare('/workers/subdomain'))?.subdomain;
if (!subdomain) throw new Error('Open Workers & Pages once in the Cloudflare dashboard to choose a workers.dev name, then run this again.');
const url = (name) => `https://medalert-${name}.${subdomain}.workers.dev`;

const db = (await cloudflare('/d1/database?name=medalert')).find((d) => d.name === 'medalert') ?? await cloudflare('/d1/database', 'POST', { name: 'medalert' });

const set = (text, key, value) => {
  const next = text.replace(new RegExp(`("${key}": )"[^"]*"`), (_, k) => k + JSON.stringify(value));
  if (next === text && !text.includes(`"${key}": ${JSON.stringify(value)}`)) throw new Error(`${key} not found in wrangler.jsonc`);
  return next;
};
let config = readFileSync(`${API_DIR}/wrangler.jsonc`, 'utf8');
for (const [k, v] of Object.entries({
  database_id: db.uuid, PUBLIC_API_URL: url('api'), ALLOWED_ORIGINS: ['web', 'app', 'admin'].map(url).join(','),
})) config = set(config, k, v);
writeFileSync(`${API_DIR}/${CONFIG}`, config);

show('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--remote', '--config', CONFIG], { cwd: API_DIR });
show('npx', ['wrangler', 'deploy', '--config', CONFIG], { cwd: API_DIR });

const existing = JSON.parse(run('npx', ['wrangler', 'secret', 'list', '--config', CONFIG], { cwd: API_DIR })).map((s) => s.name);
const secrets = Object.fromEntries(['ADMIN_EMAILS', 'TEST_CODE', 'RESEND_WEBHOOK_SECRET'].filter((k) => env[k]).map((k) => [k, env[k]]));
// Created once and never replaced: a new DATA_KEY would make stored health data unreadable.
if (!existing.includes('DATA_KEY')) secrets.DATA_KEY = env.DATA_KEY || randomBytes(32).toString('base64');
if (!existing.includes('OTP_KEY')) secrets.OTP_KEY = randomBytes(32).toString('base64');
if (!existing.includes('VAPID_KEY')) {
  // Signs reminders to browsers. A new one would cut off every browser that turned reminders on.
  const { privateKey } = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const { x, y, d } = await webcrypto.subtle.exportKey('jwk', privateKey);
  secrets.VAPID_KEY = JSON.stringify({ x, y, d });
}
for (const [k, v] of Object.entries(secrets)) run('npx', ['wrangler', 'secret', 'put', k, '--config', CONFIG], { cwd: API_DIR, input: v });
// Removed from GitHub, or no longer used.
for (const k of ['TEST_CODE', 'TEST_EMAILS']) if (existing.includes(k) && !env[k]) await cloudflare(`/workers/scripts/medalert-api/secrets/${k}`, 'DELETE');

const build = { ...env, NEXT_PUBLIC_API_URL: url('api'), NEXT_PUBLIC_APP_URL: url('app'), NEXT_PUBLIC_SITE_URL: url('web'), EXPO_PUBLIC_API_URL: url('api'), EXPO_PUBLIC_SITE_URL: url('web'), VITE_API_URL: url('api') };
show('npm', ['run', 'build', '-w', '@medalert/web'], { env: build });
splitAndroidFile();
show('npm', ['run', 'export:web', '-w', '@medalert/mobile'], { env: build });
show('npm', ['run', 'build', '-w', '@medalert/admin'], { env: build });
for (const dir of ['web', 'mobile', 'admin']) show('npx', ['wrangler', 'deploy'], { cwd: `apps/${dir}` });

// A new address can take a minute to start answering.
for (const page of [`${url('api')}/v1/health`, url('web'), `${url('web')}/med-alert.apk`, url('app'), url('admin')]) {
  let ok = false;
  for (let i = 0; i < 18 && !ok; i++) {
    if (i) await sleep(10_000);
    ok = await fetch(page, { method: page.endsWith('.apk') ? 'HEAD' : 'GET' }).then((r) => r.ok, () => false);
  }
  if (!ok) throw new Error(`${page} is not answering. Everything was uploaded; wait a few minutes and open it yourself.`);
}

console.log(`\nWebsite    ${url('web')}\nApp        ${url('app')}\nStaff      ${url('admin')}\nAPI health ${url('api')}/v1/health`);

/** The signed Android file comes from the android-file branch. Cloudflare takes files of up to 25 MB; apps/web/worker.js joins the parts. */
function splitAndroidFile() {
  const file = readFileSync('android-file/med-alert.apk');
  const PART = 20 * 1024 * 1024;
  mkdirSync('apps/web/out/android', { recursive: true });
  const parts = [];
  for (let at = 0; at < file.length; at += PART) {
    parts.push(`${parts.length}.bin`);
    writeFileSync(`apps/web/out/android/${parts.at(-1)}`, file.subarray(at, at + PART));
  }
  writeFileSync('apps/web/out/android/parts.json', JSON.stringify({ size: file.length, parts }));
}
