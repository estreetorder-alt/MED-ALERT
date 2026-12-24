# Putting it online

Everything runs on one Cloudflare account at free `workers.dev` addresses. You do not need a domain, and you do not need to install anything: all steps are in the browser.

## Test version, no domain needed

1. **Create the Cloudflare key.** Open [this link](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22d1%22%2C%22type%22%3A%22edit%22%7D%5D&accountId=%2A&zoneId=all&name=MED%20ALERT). It fills in the two permissions needed (Workers Scripts: Edit, and D1: Edit). Choose **Continue to summary**, then **Create Token**, and copy it. It is shown only once.
2. **Save four secrets in GitHub.** Open [New repository secret](https://github.com/estreetorder-alt/MED-ALERT/settings/secrets/actions/new) once for each row. Secrets stay hidden even though this repository is public.

   | Name | Value |
   |---|---|
   | `CLOUDFLARE_API_TOKEN` | the key from step 1 |
   | `CLOUDFLARE_ACCOUNT_ID` | the Account ID at the right of [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) |
   | `ADMIN_EMAILS` | your email; it becomes the first administrator |
   | `TEST_CODE` | a number you make up, 8 to 12 digits. It is your sign-in code while testing |

3. **Start it.** Open [Deploy to Cloudflare](https://github.com/estreetorder-alt/MED-ALERT/actions/workflows/deploy.yml), choose **Run workflow**, then the green **Run workflow** button. When it finishes, the last lines of the "node scripts/deploy.mjs" step show your addresses.
4. **Sign in** at the app address with your email and your `TEST_CODE`. No email is sent. The same sign-in opens the staff dashboard.

**Inviting testers:** add a secret `TEST_EMAILS` with their addresses, separated by commas, run the deploy again, and give them the code yourself. Everyone else is refused.

Anyone who has the code and knows a tester's email can open that tester's account, including yours. So use made-up health details while testing, give the code only to people you trust, and change it if it gets out.

**Real emails while testing (optional):** a free [Resend](https://resend.com) account can email without a domain, but only to the address you signed up to Resend with. Add its key as `RESEND_API_KEY`, then add yourself as an emergency contact with that address to see real alert emails. Alerts to anyone else will fail until you have a domain.

## When you have a domain

1. Verify the domain in Resend, and add the secrets `RESEND_API_KEY` and `EMAIL_FROM` (for example `MED ALERT <hello@yourdomain.com>`).
2. Delete the secrets `TEST_CODE` and `TEST_EMAILS`, and run the deploy again. Sign-in then uses one-time codes by email and is open to everyone.
3. Optional, for text messages: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`. Twilio charges for these.

The website and app keep their `workers.dev` addresses until the new domain is connected to them.

The deploy has been rehearsed from start to finish against a stand-in for Cloudflare, not yet against a real account.

## Before real people depend on it

- Move to Workers Paid (from $5 a month) and raise `TICK_BATCH`. On the free plan the database returns errors once the daily limit is reached, which would stop check-ins.
- Set your own `DATA_KEY` secret (`openssl rand -base64 32`) before the first deploy and keep a copy somewhere safe. If none is set, one is created and cannot be read back. Without it, encrypted health data cannot be recovered.
- Set up monitoring that warns you if the every-minute job stops.
- Put the staff dashboard behind Cloudflare Access for a second sign-in step.
- Have a lawyer review the privacy policy, terms, and whether HIPAA applies.

## Phone apps

`npx eas-cli build` from `apps/mobile` builds both apps in Expo's cloud. Set `EXPO_PUBLIC_API_URL` first. Needs a free Expo account; `eas init` adds the project id that push notifications require. Store release also needs an Apple Developer account and a Google Play **organization** account.
