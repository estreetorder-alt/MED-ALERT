# MED ALERT

Daily safety check-ins, SOS alerts and medication reminders for people who live alone, and the people who care about them.

| Folder | What it is |
|---|---|
| `apps/mobile` | iPhone and Android app (Expo). The same code also runs in a browser. |
| `apps/web` | Public website (Next.js, exported as plain files) |
| `apps/admin` | Staff dashboard (Vite) |
| `apps/api` | Backend on Cloudflare Workers with a Cloudflare D1 database |
| `packages/shared` | Schedule rules, event names, Bluetooth decoders, colors and types used by all of them |

## Run it on your computer

Needs Node 22 and npm 11 or later (`npm install -g npm@12`; npm 10 fails to install this project).

```sh
npm install
cp apps/api/.dev.vars.example apps/api/.dev.vars   # then set DATA_KEY to the output of: openssl rand -base64 32, and OTP_KEY to any text
npm run api                                        # http://localhost:8787
npm run web -w @medalert/mobile                    # the app, http://localhost:8081
npm run web                                        # the website, http://localhost:3000
npm run admin                                      # staff dashboard, http://localhost:5173 (sign in as admin@example.com)
```

Local mode shows sign-in codes on screen and simulates every message. The minute-by-minute job does not run by itself locally; trigger it with `curl "localhost:8787/__scheduled?cron=*+*+*+*+*"`.

`npm test` runs the tests. `npm run typecheck` checks types (build the website once first).

More: [progress and test report](docs/PROGRESS.md), [architecture](docs/ARCHITECTURE.md), [deployment](docs/DEPLOY.md).
