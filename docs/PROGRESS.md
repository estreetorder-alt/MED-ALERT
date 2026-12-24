# Progress and test report

Last updated 2026-12-24.

"Tested" means automated tests or a scripted browser run passed. **Nothing has run on a real phone or watch yet, and no real message has been sent.**

| Area | State | How it was tested |
|---|---|---|
| Sign-in codes, 5-device limit, device removal | Implemented, tested | API tests, browser |
| Check-ins, reminders, snooze, missed, contact order, late answer | Implemented, tested | API tests that step the clock minute by minute, browser |
| SOS, contact page, acknowledge, respond, resolve, cancel, repeat | Implemented, tested | API tests, two browsers at once |
| Offline answers and offline SOS | Implemented, tested | Browser with the network off |
| Medications, doses, history | Implemented, tested | API tests, browser |
| Medical profile, access log, export, account deletion | Implemented, tested | API tests |
| My Circle | Implemented, tested | API tests. Location sharing between connections is not built. |
| Readings by hand | Implemented, tested | API tests, browser |
| Public website, staff dashboard | Implemented, tested | Browser |
| Email (Resend), texts (Twilio), push (Expo) | Implemented, not tested with a real account | Twilio retry and delivery callback tested with a stand-in |
| Test version without a domain (invited testers, shared code) | Implemented, tested | API tests, browser |
| Deploy to Cloudflare | Live test version since 2026-12-24 | Real deploy; all four addresses answered. Sign-in on the live version not yet confirmed. |
| Android app | Test file builds; never opened on a phone | Build, signature and package checks |
| iPhone app | Not built yet; needs an Apple Developer account | App compiles to JavaScript for iOS |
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
- 2026-12-23: No black anywhere; navy text on white and light blue.
