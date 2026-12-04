# Mail deployment

The production checkout is `/home/nick/mail` on `nick-blog` (project `aline-team`, zone `us-central1-c`). Use Node 24 from `/home/nick/.nvm/versions/node/v24.22.3/bin`.

After pulling the intended commit, run `bash scripts/deploy-mail.sh`. It installs dependencies, audits, tests and builds in a private staging directory before briefly stopping only the PM2 `mail` app. It preserves the previous build, dependencies and an SQLite backup in a private rollback directory, checks HTTP readiness and authentication, and verifies the other PM2 services were not restarted. A failed switch automatically restores the previous build and dependencies. Retain protected backup directories until the deployment is accepted; do not publish them or put them under `public`.

The app listens on `127.0.0.1:3100`; Nginx remains the public entry point and overwrites `X-Real-IP`. Do not expose the application port directly, because login throttling trusts that proxy header. Keep `.env.local` and database files at mode `600`, and the data directory at `700`. Uploads remain readable by Nginx.

`JWT_SECRET` must be a strong private random value (prefer 32+ characters). There is no development fallback. Keep the existing production key when deploying this change: historical unsubscribe signatures depend on it. Versioned sessions invalidate older cookies once, and password changes/logout invalidate existing sessions. Initial account creation in production is disabled unless explicitly bootstrapped with `ALLOW_INITIAL_SETUP=true`; turn that flag off after setup.

Security verification: `npm test`, `node tests/resend-webhook.cjs`, `npm audit`, `npm run build`. Browser regression: install Playwright Chromium, then run `node tests/security-browser.cjs`; an existing Chrome can be selected via `CHROME_PATH`. Feature tests use a clearly scoped authorized API wrapper stub; `tests/security.test.cjs` separately exercises the real authentication boundary.

When explicitly requested, `bash scripts/deploy-mail.sh --skip-tests` skips the audit and test suites, retaining the production build, private rollback backup, readiness checks and other-service process checks.
