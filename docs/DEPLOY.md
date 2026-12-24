# Putting it online

Everything runs on one Cloudflare account. The deploy runs from GitHub; nothing needs to be installed.

1. Create a free account at https://dash.cloudflare.com and open **Workers & Pages** once to choose your `workers.dev` name.
2. Create an API token (My Profile > API Tokens > Create Token > **Edit Cloudflare Workers**) and add the permission **Account, D1, Edit**.
3. In this repository open Settings > Secrets and variables > Actions, and add:

| Secret | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | the token from step 2 |
| `CLOUDFLARE_ACCOUNT_ID` | shown on the Workers & Pages overview |
| `ADMIN_EMAILS` | your email; it becomes the first administrator |
| `RESEND_API_KEY`, `EMAIL_FROM` | from https://resend.com. **Without email nobody can sign in.** Sending to other people needs a domain you own. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | optional, for text messages |

4. Open Actions > **Deploy to Cloudflare** > Run workflow. The addresses are printed at the end.

The deploy script has not been run against a real account yet.

## Before real people depend on it

- Move to Workers Paid (from $5 a month) and raise `TICK_BATCH`. On the free plan the database returns errors once the daily limit is reached, which would stop check-ins.
- Set your own `DATA_KEY` secret (`openssl rand -base64 32`) before the first deploy and keep a copy somewhere safe. If none is set, one is created and cannot be read back. Without it, encrypted health data cannot be recovered.
- Set up monitoring that warns you if the every-minute job stops.
- Put the staff dashboard behind Cloudflare Access for a second sign-in step.
- Have a lawyer review the privacy policy, terms, and whether HIPAA applies.

## Phone apps

`npx eas-cli build` from `apps/mobile` builds both apps in Expo's cloud. Set `EXPO_PUBLIC_API_URL` first. Needs a free Expo account; `eas init` adds the project id that push notifications require. Store release also needs an Apple Developer account and a Google Play **organization** account.
