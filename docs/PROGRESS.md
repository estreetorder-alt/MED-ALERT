# Progress and test report

Last updated 2026-12-24.

"Tested" means automated tests or a scripted browser run passed. **Nothing has run on a real phone or watch yet, and no real message has been sent.**

| Area | State | How it was tested |
|---|---|---|
| Accounts with a password, remember me, reset codes, 5-device limit | Implemented, tested | API tests, browser |
| App lock with face or fingerprint | Implemented, tested in a browser only | Virtual fingerprint reader. Not tried on a phone |
| Daily plan: 1, 2, 3, every few hours, own times | Implemented, tested | API tests, browser |
| Live location with chosen contacts | Implemented, tested | API tests, two browsers. The Android service that goes on with the screen off is not tried on a phone. iPhone and browser share only while open |
| SOS location with the screen off (Android) | Implemented, awaiting a phone test | API tests |
| Phone battery shown to chosen contacts, warning at 15% | Implemented, tested | API tests, two browsers. iPhone browsers do not give the battery level |
| Photos: profile, medicine, SOS | Implemented, tested | API tests, browser with chosen files. Camera not tried on a phone |
| Contact from the phone's address book | Implemented | Browser with a stand-in address book. Not tried on a phone |
| Help in the app, guides on the website | Implemented, tested | Browser |
| Google Firebase for Android alerts | Server and app ready, needs a Firebase project | API tests with a stand-in for Google |
| Alerts to a contact's own app | Implemented, tested | API tests, two browsers. The Android app only rings for others while it is open, because Google push (Firebase) is not set up. The browser app rings when closed |
| Reminders to the browser app (the iPhone route) | Implemented, tested except real delivery | Encryption matches the RFC 8291 example; showing it tested in Chromium. Not tried on an iPhone |
| Provider connections: Twilio, Telnyx, Gmail, Resend | Implemented, not tested with a real account | API tests with stand-ins |
| Check-ins, reminders, snooze, missed, contact order, late answer | Implemented, tested | API tests that step the clock minute by minute, browser |
| SOS, contact page, acknowledge, respond, resolve, cancel, repeat | Implemented, tested | API tests, two browsers at once |
| Offline answers and offline SOS | Implemented, tested | Browser with the network off |
| Medications, doses, history | Implemented, tested | API tests, browser |
| Medical profile, access log, export, account deletion | Implemented, tested | API tests |
| My Circle | Implemented, tested | API tests. Live location goes to emergency contacts, not to My Circle. |
| Readings by hand | Implemented, tested | API tests, browser |
| Public website, staff dashboard | Implemented, tested | Browser |
| Deploy to Cloudflare | Live test version since 2026-12-24 | Real deploy; all four addresses answered. Sign-in on the live version not yet confirmed. |
| Android app | Downloadable from the website; never opened on a phone | Build, signature and package checks |
| iPhone app | Runs from the Home Screen through Safari. App Store version needs a paid Apple account | Code compiles to JavaScript for iOS |
| Reminders and answer buttons on a phone | Implemented, awaiting a phone test | None on a phone. Check on Android 14 and later that reminders ring on time, because exact alarms are off there until the person allows them. |
| Answering from a watch | Experimental, awaiting hardware | None |
| Bluetooth monitors | Partly implemented | Decoders tested with sample data. No Bluetooth connection code yet. |
| Native Apple Watch and Wear OS apps | Not started | |
| Rings, trackers, pendants, buttons, home sensors | Not supported yet | Each needs manufacturer access or chosen hardware |
| Fall detection | The server accepts fall events; nothing sends them yet | API tests |
| Subscriptions and payments | Not started | Prices not decided |

## Order of work

1. Deploy, then build for one iPhone and one Android phone. Test reminders locked, closed, in battery saver and offline.
2. Real email and text delivery.
3. Native watch apps.
4. Bluetooth connection for one blood pressure monitor and one oximeter.
5. Independent security review, accessibility testing with older adults.

## Decisions

- 2026-12-23: Cloudflare for the database (chosen by Snapect). Website also on Cloudflare instead of Vercel, to keep one account and one bill.
- 2026-12-23: No black anywhere. 2026-12-24: bright sky blue instead of the darker blue.
- 2026-12-24: Everything stays on Cloudflare (Snapect). Passwords added at their request; the hash uses fewer rounds than usual because Workers Free allows 10 ms of CPU, so a secret outside the database is mixed in.
