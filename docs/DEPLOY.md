# Putting it online

Everything runs on one Cloudflare account at free `workers.dev` addresses. No domain is needed, and all steps are in the browser.

1. **Create the Cloudflare key.** Open [this link](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22d1%22%2C%22type%22%3A%22edit%22%7D%5D&accountId=%2A&zoneId=all&name=MED%20ALERT). It fills in the two permissions needed (Workers Scripts: Edit, and D1: Edit). Create the token and copy it. It is shown only once.
2. **Save four secrets in GitHub.** Open [New repository secret](https://github.com/estreetorder-alt/MED-ALERT/settings/secrets/actions/new) once for each row.

   | Name | Value |
   |---|---|
   | `CLOUDFLARE_API_TOKEN` | the key from step 1 |
   | `CLOUDFLARE_ACCOUNT_ID` | the Account ID at the right of [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) |
   | `ADMIN_EMAILS` | your email; only this address can become the administrator |
   | `TEST_CODE` | a number you make up, 8 to 12 digits. It is the administrator's own sign-in code. Never share it |

3. **Start it.** Open [Deploy to Cloudflare](https://github.com/estreetorder-alt/MED-ALERT/actions/workflows/deploy.yml) and choose **Run workflow**. The addresses are printed at the end. Run it again after any change.

## First steps after the deploy

- **You:** open the staff dashboard, choose **Sign in with a code instead**, and enter `ADMIN_EMAILS` and `TEST_CODE`. Then choose a password. It works in the app too.
- **Your team:** each person installs the app from the website's Get the app page and creates their own account.
- **Forgotten passwords:** until email is connected, open the person in the dashboard under Users and choose **Make a password reset code**.

## Email and text messages

Connect providers in the staff dashboard, under **Providers**. The numbers or addresses on the account are listed there to choose from.

| Provider | What you need | Cost |
|---|---|---|
| Gmail | an app password from the Google account | free, about 500 emails a day |
| Resend | a domain you own | free tier, then paid |
| Twilio, Telnyx | an account and a number that can send texts | paid per number and per text. US numbers must also be registered before carriers deliver their texts |

Makers of devices are connected on the same page, under **Device makers**. Without them the app offers the other ways to connect.

| Maker | Where to register | Cost and limits |
|---|---|---|
| Oura | [developer.ouraring.com](https://developer.ouraring.com), scopes `heartrate` and `spo2` | free; 10 people until Oura approves the app. The person needs an Oura membership |
| Fitbit and Pixel Watch | [Google Cloud console](https://console.cloud.google.com), Google Health API, OAuth client of type Web application | free up to 100 people; beyond that a yearly security assessment of about 500 to 4,500 US dollars |
| Withings | [developer.withings.com](https://developer.withings.com), Public API | free; the ECG list needs a paid plan |

Each card shows the return address to give to the maker.

Once email is connected, new accounts must confirm their address with a code.

Keys are encrypted in the database with `DATA_KEY`. Only administrators can change them, and the password is asked again each time.

## Android alerts when the app is closed

Free, through Google Firebase:

1. In the [Firebase console](https://console.firebase.google.com/) create a project, then add an Android app with the package name `com.medalert.app`. Download `google-services.json` and put it in `apps/mobile/`, with `"googleServicesFile": "./google-services.json"` under `android` in `apps/mobile/app.json`. Build a new Android file. This file is not secret.
2. In Project settings, Service accounts, choose **Generate new private key**. Add that file in the staff dashboard under **Providers**, Google Firebase. This one is secret and never belongs in the repository.

## Android file

The website serves `med-alert.apk` itself. The deploy takes it from the [android-file](https://github.com/estreetorder-alt/MED-ALERT/tree/android-file) branch, which holds only that file. To publish a new one, replace the file there and run the deploy. Every new file must have a higher `versionCode` in `apps/mobile/app.json` and be signed with the same key, or phones refuse to update. The key is not in this repository.

## Before real people depend on it

- Move to Workers Paid (from $5 a month) and raise `TICK_BATCH`. On the free plan the database returns errors once the daily limit is reached, which would stop check-ins.
- Set your own `DATA_KEY` secret (`openssl rand -base64 32`) before the first deploy and keep a copy somewhere safe. If none is set, one is created and cannot be read back. Without it, encrypted health data cannot be recovered.
- Set up monitoring that warns you if the every-minute job stops.
- Put the staff dashboard behind Cloudflare Access for a second sign-in step.
- Have a lawyer review the privacy policy, terms, and whether HIPAA applies.

## Phone apps

`npx eas-cli build` from `apps/mobile` builds both apps in Expo's cloud. Set `EXPO_PUBLIC_API_URL` first. Needs a free Expo account; `eas init` adds the project id that push notifications require. Store release also needs an Apple Developer account and a Google Play **organization** account.
