# Phishing Detection & Cybersecurity Awareness Platform: Backend API

REST API for the URL risk checker, awareness content, quizzes, reporting and admin tools.
**The API contract for frontend developers is in [docs/API.md](docs/API.md)** ([PDF](docs/API.pdf)).

**Stack:** Node.js 20+, Express 5, TypeScript, Prisma 6, PostgreSQL 16, Zod, Argon2id, Vitest.

## Getting started

```bash
npm install
cp .env.example .env          # then fill in DATABASE_URL and the two secrets
npx prisma migrate dev         # create tables
npm run db:seed                # super admin, default rules, settings, sample content
npm run dev                    # http://localhost:4000/api/v1
```

Check that it's up: `curl http://localhost:4000/health`.

The seed creates a super admin from `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`. Change that password after the first login. The seed is safe to run again; it skips data that already exists.

## Frontend (`web/`)

React + Vite + TypeScript app built from the Sentry UI/UX design. It covers every screen in [docs/API.md §16](docs/API.md#16-screen--endpoint-map): URL checker, results, learning content, quizzes, progress, reports, account settings and the full admin console.

```bash
cd web
npm install
cp .env.example .env           # VITE_API_BASE_URL=http://localhost:4000/api/v1
npm run dev                    # http://localhost:5173
npm run build                  # type-check + production build to web/dist
```

The backend's `CORS_ORIGINS` and `FRONTEND_URL` must include the frontend origin. The refresh cookie is `SameSite=Strict`, so in production serve the API and the frontend from the same site (for example the frontend at `app.example.com` and the API proxied at `app.example.com/api`).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start with auto-reload |
| `npm test` | Apply migrations to the test database, then run all tests |
| `npm run typecheck` | Type-check without building |
| `npm run build` / `npm start` | Compile to `dist/` and run it |
| `npm run db:migrate` | Create and apply a migration after editing `prisma/schema.prisma` |
| `npm run db:deploy` | Apply migrations in production |
| `npm run db:seed` | Seed defaults |

### Tests

Tests run against a separate database, configured in `.env.test` (`phishing_test` by default). Create it once with `createdb phishing_test`. The suite wipes that database between test files, and refuses to run unless the database name contains `test`.

## Project layout

```
prisma/
  schema.prisma          data model
  seed.ts                default admin, rules, settings, sample content
src/
  app.ts                 Express app: middleware and route mounting
  server.ts              entry point and daily retention job
  config/env.ts          validated environment variables
  detection/
    url.ts               URL validation, normalisation and privacy masking
    ruleTypes.ts         the 17 rule types: config schema, admin form metadata, evaluator
    engine.ts            scoring, risk level, cached active rule set
    defaultRules.ts      rules installed by the seed
  middleware/            auth (JWT + roles), rate limits, errors and request IDs
  modules/               one folder per API area (auth, scans, content, quizzes, reports, me, admin/*)
  lib/                   prisma, settings store, audit log, mailer, captcha, serializers
  jobs/retention.ts      deletes data past its retention period
tests/                   unit tests (detection) and integration tests (every endpoint group)
```

## How detection works

Submitted URLs are **never fetched or opened**; only the string is analysed (BRD B8/B12).

1. `url.ts` validates the input, normalises it, and parses the host into subdomain, registrable domain and public suffix using the Public Suffix List (so `evil.com.ng` is handled correctly).
2. Every **enabled** rule in the database is evaluated. Each match adds its `score` and produces a plain-language indicator from the rule's `userTitle` and `userExplanation` templates.
3. The total (capped at 0–100) maps to LOW, MEDIUM or HIGH using the admin-configurable thresholds (30 and 60 by default). A matching `forceHigh` rule, such as the blocklist, forces HIGH.
4. Only a privacy-filtered URL is stored: query values and passwords are masked.

Admins change rules, thresholds, recommendations and the blocklist through the API. The engine caches the active rule set for up to 30 seconds and refreshes it immediately after any admin change.

## Security notes

- Passwords: Argon2id. Access tokens: 15-minute HS256 JWTs. Refresh tokens: random, stored only as a SHA-256 hash, rotated on every use, delivered in an `httpOnly; SameSite=Strict` cookie. Reusing a rotated token signs the user out everywhere.
- The user is re-loaded on every request, so role changes and suspensions take effect immediately.
- Rate limits: per IP for guests and per user when signed in, configurable by admins. **The rate-limit store is in-memory**: if you run more than one instance, switch to a shared store such as `rate-limit-redis`.
- Helmet security headers, a CORS allow-list (`CORS_ORIGINS`), a 200 KB JSON body limit, and image uploads checked by their file contents (magic bytes), not by the client-supplied MIME type.
- Every admin change is written to the audit log with the actor, role, IP address and the before/after diff.
- Behind a reverse proxy, set `TRUST_PROXY` to the number of proxies so client IPs (used for rate limits) are correct.

## Production checklist

- [ ] `NODE_ENV=production` (enables `Secure` cookies), HTTPS in front of the app
- [ ] Strong random `JWT_ACCESS_SECRET` and `IP_HASH_SECRET`
- [ ] `CORS_ORIGINS`, `FRONTEND_URL` and `PUBLIC_BASE_URL` set to the real domains
- [ ] SMTP configured (otherwise emails are only logged)
- [ ] `npm run db:deploy && npm run db:seed`, then change the seeded admin password
- [ ] Database backups, with a restore test (BRD A3)
- [ ] Persistent storage for `UPLOAD_DIR` (or move uploads to object storage)
