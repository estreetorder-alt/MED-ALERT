/**
 * Puts everything on one Cloudflare account: database, API, website, browser
 * app and staff dashboard. Safe to run again; it updates what is there.
 *
 * Needs CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and ADMIN_EMAILS.
 * Optional: RESEND_API_KEY, EMAIL_FROM, TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const env = process.env;
for (const k of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'ADMIN_EMAILS']) if (!env[k]) throw new Error(`${k} is missing`);
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], ...opts });
const show = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });
const API_DIR = 'apps/api';
const CONFIG = 'wrangler.deploy.jsonc';

const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workers/subdomain`, { headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` } });
const subdomain = (await res.json()).result?.subdomain;
if (!subdomain) throw new Error('Open Workers & Pages once in the Cloudflare dashboard to choose a workers.dev name, then run this again. Also check that the token can edit Workers.');
const url = (name) => `https://medalert-${name}.${subdomain}.workers.dev`;

const databases = () => JSON.parse(run('npx', ['wrangler', 'd1', 'list', '--json'], { cwd: API_DIR }));
let db = databases().find((d) => d.name === 'medalert');
if (!db) {
  show('npx', ['wrangler', 'd1', 'create', 'medalert'], { cwd: API_DIR, input: '' });
  db = databases().find((d) => d.name === 'medalert');
}

const set = (text, key, value) => {
  const next = text.replace(new RegExp(`("${key}": )"[^"]*"`), (_, k) => k + JSON.stringify(value));
  if (next === text && !text.includes(`"${key}": ${JSON.stringify(value)}`)) throw new Error(`${key} not found in wrangler.jsonc`);
  return next;
};
let config = readFileSync(`${API_DIR}/wrangler.jsonc`, 'utf8');
for (const [k, v] of Object.entries({
  database_id: db.uuid, PUBLIC_API_URL: url('api'), ALLOWED_ORIGINS: ['web', 'app', 'admin'].map(url).join(','),
  ADMIN_EMAILS: env.ADMIN_EMAILS, EMAIL_FROM: env.EMAIL_FROM ?? '', TWILIO_FROM: env.TWILIO_FROM ?? '',
})) config = set(config, k, v);
writeFileSync(`${API_DIR}/${CONFIG}`, config);

show('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--remote', '--config', CONFIG], { cwd: API_DIR });
show('npx', ['wrangler', 'deploy', '--config', CONFIG], { cwd: API_DIR });

const existing = JSON.parse(run('npx', ['wrangler', 'secret', 'list', '--config', CONFIG], { cwd: API_DIR })).map((s) => s.name);
const secrets = Object.fromEntries(['RESEND_API_KEY', 'RESEND_WEBHOOK_SECRET', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN'].filter((k) => env[k]).map((k) => [k, env[k]]));
// Created once and never replaced: a new DATA_KEY would make stored health data unreadable.
if (!existing.includes('DATA_KEY')) secrets.DATA_KEY = env.DATA_KEY || randomBytes(32).toString('base64');
if (!existing.includes('OTP_KEY')) secrets.OTP_KEY = randomBytes(32).toString('base64');
for (const [k, v] of Object.entries(secrets)) run('npx', ['wrangler', 'secret', 'put', k, '--config', CONFIG], { cwd: API_DIR, input: v });

const build = { ...env, NEXT_PUBLIC_API_URL: url('api'), NEXT_PUBLIC_APP_URL: url('app'), NEXT_PUBLIC_SITE_URL: url('web'), EXPO_PUBLIC_API_URL: url('api'), VITE_API_URL: url('api') };
show('npm', ['run', 'build', '-w', '@medalert/web'], { env: build });
show('npm', ['run', 'export:web', '-w', '@medalert/mobile'], { env: build });
show('npm', ['run', 'build', '-w', '@medalert/admin'], { env: build });
for (const dir of ['web', 'mobile', 'admin']) show('npx', ['wrangler', 'deploy'], { cwd: `apps/${dir}` });

console.log(`\nWebsite    ${url('web')}\nApp        ${url('app')}\nStaff      ${url('admin')}\nAPI health ${url('api')}/v1/health`);
