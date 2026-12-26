# Architecture

## Main decisions

**The server decides that a check-in was missed, not the phone.** A phone that is off, broken or offline cannot report itself. A Cloudflare cron job runs every minute, sends reminders, and alerts contacts.

**The phone also rings by itself.** The app keeps up to 8 days of reminders on the phone (at most 60, an iOS limit) so they ring without internet. It tells the server how far they reach (`local_reminders_until`), and the server sends the first reminder itself only after that time. Later reminders always come from the server.

**Alerts cannot be lost halfway.** Every state change and the messages it causes are written in one database transaction to an outbox (`notifications`), then sent and retried.

**First valid answer wins.** Answers are conditional updates (`WHERE status = 'pending'`). A second device gets the stored result. Every request carries an id, so a repeat has no effect.

**Contacts need no account.** Each alert has its own secret link. The page works without JavaScript and is served by the API, so it does not depend on the website.

**Passwords.** Hashed with PBKDF2 at 25,000 rounds, then mixed with a secret kept outside the database. That is fewer rounds than usually advised, because Workers Free allows 10 ms of CPU per request; raise `ROUNDS` after moving to Workers Paid. Attempts are limited per account and per address.

**Providers.** Keys for Twilio, Telnyx, Gmail and Resend are entered in the staff dashboard, encrypted in the `providers` table, and never sent back to a browser.

**Live location.** The phone posts to `/v1/sharing/position` about once a minute while someone may see it or an SOS is open, and stops when the answer says `wanted: false`. Only the newest position is kept, encrypted, and it is deleted when sharing ends.

**Photos.** The app shrinks them to at most 300 KB, which also removes the place they were taken. They are encrypted in D1, so no storage service with a card on file is needed. SOS photos are deleted after 30 days.

**Alerts between apps.** A contact connects their own app with a one-time code. Their browser app is reached by web push even when closed. The Android app is reached through Google Firebase once a project is connected (`apps/api/src/fcm.ts`); until then it looks for alerts about every half hour while closed.

**Staff cannot read medical data.** There is no staff route that returns it, for any role.

## Data

`users`, `login_devices` (max 5), `sessions`, `otp_codes` · `contacts` (emergency contacts) · `checkin_schedules`, `checkins` · `sos_events`, `alerts` (one per contact), `notifications` · `medications`, `medication_times`, `doses` · `medical_profiles`, `medical_access_log` · `device_models` (compatibility registry), `health_devices`, `cloud_accounts`, `cloud_signins`, `measurements`, `events` · `circle_settings`, `circle_links` · `support_requests`, `audit_log`.

Medical profiles, medication details and readings are encrypted (AES-256-GCM, bound to the owner) before they reach the database. Login devices, health devices, contacts and My Circle are separate tables on purpose: none grants anything in another. `users.account_type` leaves room for caregivers and organizations.

## Check-in states

`pending` → `confirmed`, `help_requested` (opens an SOS), `cancelled`, or `missed` → `confirmed_late`. A missed check-in alerts contacts one at a time. It never creates an SOS.

SOS status is worked out from what has been confirmed: `created`, `sent`, `delivered` (only from a signed provider callback), `viewed`, `acknowledged`, `responding`, then `resolved` or `cancelled`.

## How devices connect

Each row in `device_models` lists its `routes`:

- `bluetooth`: standard health profiles. The app holds the connection (`apps/mobile/src/lib/bluetooth.ts`, or `bluetooth.web.ts` with Web Bluetooth).
- `button`, `sensor`: Android only. A foreground service in `apps/mobile/modules/device-watch` listens for BTHome broadcasts, or keeps a connection to a simple button, and posts to the device's link itself. It works without the JavaScript side, so also when the app is closed.
- `link`: `POST /d/:token`. The token identifies one device, is stored as a hash, can only add events and is replaced by making a new one. Accepts our own JSON and Traccar's forwarded events. A GET never acts, so link previews cannot raise an SOS.
- `health_connect`: the Android app reads new records on opening and in its background task.
- `oura`, `google_health`, `withings`: OAuth accounts. Tokens are encrypted. A second cron entry syncs one account per run, to stay inside the Workers Free limits.
- `mirror`: the phone's own notifications on a paired watch.

Home sensors record activity. They never answer a check-in.

## Adding a device

1. Add a row to `device_models` with an honest compatibility label and its routes.
2. If no route fits, write an adapter that turns the device's data into the shared event shape (`packages/shared/src/events.ts`).
3. Send it to `POST /v1/devices/:id/events`. Validation, duplicate protection, storage and SOS handling are already there.

Devices cannot send a check-in confirmation. Standard Bluetooth health profiles are decoded in `packages/shared/src/gatt.ts`.

**Smartwatches.** Phones pass notifications and their buttons on to a paired watch, so check-in and medication answers may work before there is a watch app. The next step is a small native app per platform (SwiftUI with WatchConnectivity; Kotlin with the Wear OS Data Layer) for SOS from the wrist and battery status.

## Moving to AWS later

The API is plain TypeScript on Hono, which also runs on Node and Lambda. D1 is SQLite, so the schema moves to Postgres with small changes. Cloudflare-specific parts: the `DB` binding and the cron entry in `src/index.ts`.
