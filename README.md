# Homestead

A self-hosted household app for two people sharing a rented place: the
expense ledger (bills, splits, pair-level settle-up with mark-as-sent →
confirm) and the tenancy logbook (issues + notices, photo log, lease
dates + reminders, move-out packet) under one roof.

Homestead is a merge of two apps: the engine of
[FairShare](https://github.com/KiranTheRam/FairShare) and the features and
Homebody design system of Latch.

Next.js 16 · React 19 · Drizzle · Postgres 17 · web push · sharp.

## Run

```
cp .env.example .env   # set DATABASE_URL, HOMESTEAD_SETUP_TOKEN, CRON_SECRET
npm ci && npm run dev
```

Migrations run at server start. First visit `/onboarding` to bootstrap the
administrator, then create users and a household from `/admin`.

Point something at `POST /api/cron/recurring` (Bearer `CRON_SECRET`) every
15 minutes: it generates recurring bills, syncs the shared phone calendar,
and sends date/stale-issue reminders.
