# Homestead

**Everything two people need to run a shared rented home: the money and the place itself, together in one calm app.**

Splitting rent is only half of living together. There's also the leaky radiator you emailed the landlord about, the move-in photos you'll want when the deposit is on the line, and the lease date creeping up that nobody's tracking. Homestead keeps both halves in one place: a clean expense ledger *and* a tidy logbook for the tenancy.

It's a self-hosted app you run yourself, works great on your phone, and is built for exactly two housemates.

![Homestead home screen](screenshots/home-desktop.png)

---

## Why it exists

Most "split the bills" apps stop at the money. Most "rental" tools are landlord software. Homestead is neither. It's for the two people actually living in the place. One screen tells you where you stand on money, what's broken, and what's coming up. Everything is yours, on your own server, no accounts with a third party.

---

## A look inside

Homestead has five simple tabs.

### 💸 Pay — who owes who

Add a bill, split it, and settle up. When someone pays you back they mark it as sent, and you confirm it, so the balance only moves when you both agree. No awkward "did you Venmo me?" texts.

![The Pay tab](screenshots/pay-desktop.png)

### 🔧 Issues — what's broken, and the paper trail

Log anything that needs fixing, send the landlord a notice right from the app, and keep every reply in one thread. When it's time to argue about a deposit, the whole history is there.

![The Issues tab](screenshots/issues-desktop.png)

### 📷 Photos — proof, organized

A photo log for move-in shots, damage, and filed documents like the signed lease. Sorted by month and by room, so "what did the bathroom look like when we moved in?" is one tap away.

![The Photos tab](screenshots/photos-desktop.png)

### 📅 Dates — nothing sneaks up on you

A shared calendar for rent day, trash day, inspections, and the big lease deadlines, with reminders so they don't get forgotten.

![The Dates tab](screenshots/dates-desktop.png)

### 🏠 The lease — the countdown that matters

A clear, at-a-glance view of your tenancy: how many days are left, what happens at the end (walkthrough, keys back, deposit window), and a printable move-out packet when the time comes.

![The lease screen](screenshots/lease-desktop.png)

---

## What's in the box

**Money**
- Add bills and split them evenly, by percentage, or by fixed amounts
- Record who actually paid: rent this month might be you, groceries might be them
- Settle up with a "mark as sent → confirm" handshake so balances never move behind your back
- Clear running history of every bill and payment

**The place**
- Track issues from "just noticed" to "resolved," with landlord notices and replies logged
- A photo and document log, filed by month and room
- Lease details, key dates, and a days-left countdown
- A printable move-out packet for handing the place back

**Staying on top of it**
- A shared calendar with reminders
- A home screen that surfaces what needs you right now: bills to confirm, open issues, the next date
- Live updates, so when your housemate adds something it shows up on your screen within a second
- Installs to your phone like a real app, and sends push notifications

---

## Make it yours

Four built-in looks. Pick the one that feels like home. Your choice is saved to your account.

![Homestead in the Butter theme](screenshots/home-butter-desktop.png)

## On your phone

Homestead is designed mobile-first and installs to your home screen as an app (PWA), no app store needed.

<img src="screenshots/home-mobile.png" alt="Homestead on mobile" width="360">

---

## Run it yourself

Homestead is self-hosted: you run it on your own machine or server, and your data never leaves it. You'll need Docker.

**1. Get the code and create your config**

```bash
git clone <your-homestead-repo-url> homestead
cd homestead
cp .env.example .env
```

**2. Fill in `.env`**

Generate a few random secrets (each one different):

```bash
openssl rand -base64 36   # database password
openssl rand -base64 36   # one-time setup token
openssl rand -base64 36   # scheduler secret
```

Then edit `.env` and set:

- `POSTGRES_PASSWORD` — the database password you generated
- `HOMESTEAD_SETUP_TOKEN` — the one-time token you'll use to create the first account
- `CRON_SECRET` — the scheduler secret
- `APP_ORIGIN` — the exact public address you'll use, e.g. `https://home.example.com` (no trailing slash)
- *(optional)* the `VAPID_*` values if you want push notifications — generate them with `npx web-push generate-vapid-keys`

**3. Start it**

```bash
docker compose up -d
```

The database sets itself up automatically on first start. The app listens on `127.0.0.1:3000`; put your own HTTPS reverse proxy (Caddy, Nginx, Cloudflare Tunnel, etc.) in front of it.

**4. Set up your household**

Open the app in your browser. On the very first visit you're taken to a short setup wizard that walks you through it:

1. **Your admin account** — enter your `HOMESTEAD_SETUP_TOKEN`, your name, email, and a strong password (12+ characters with an uppercase letter, a lowercase letter, and a number).
2. **Your household** — name it and pick a currency and time zone.
3. **Your two housemates** — add each person with a starter password they can change after signing in.

The admin account manages logins and households but stays out of the money. Once the first account exists, the wizard steps aside and the app goes to the normal login. Your housemates set the lease dates and add the first bill once they sign in.

**5. Reminders (optional but recommended)**

A background job generates recurring bills, syncs a shared phone calendar, and sends date and issue reminders. Point any scheduler at it every 15 minutes:

```
POST /api/cron/recurring
Authorization: Bearer <your CRON_SECRET>
```

The included Docker Compose stack already does this for you.

### A note on HTTPS

The login cookie is secure by default, so Homestead expects to be served over HTTPS in real use. For local testing only, you can set `COOKIE_SECURE=false` and use an `http://localhost` address. Never do that on a public server.

### Optional: one login for everything (Cloudflare Access)

If you put [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/) in front of Homestead, it can be your single sign-on: once someone clears the Cloudflare gate, they land straight in the app with no second password screen. Set two values in your environment:

- `CF_ACCESS_TEAM_DOMAIN` — your Zero Trust team domain, e.g. `yourteam.cloudflareaccess.com`
- `CF_ACCESS_AUD` — the Application Audience (AUD) tag shown on your Access application

The signed-in email has to match an existing Homestead account (create it in the admin console first). Homestead verifies Cloudflare's signed token, so a request that didn't come through Cloudflare (like hitting the app's LAN address directly) can't use this shortcut. The normal email/password login still works at `/login` as a fallback, so you're never locked out if Cloudflare is unavailable.

---

## For developers

Local setup:

```bash
npm ci
# start a Postgres, then point DATABASE_URL at it
npm run dev
```

Database migrations run automatically when the server starts. Handy checks:

```bash
npm run lint
npm test
```

### How it's built

Next.js 16 · React 19 · Postgres 17 (via Drizzle) · Web Push · image processing with sharp. It's one self-contained web app plus a Postgres database, with no external services required.

Homestead grew out of two earlier projects: the money engine came from a household expense-splitter, and the tenancy features and design came from a rental-logbook app. This repo merges them into one.

---

## Security

Homestead handles logins, sessions, and per-household access control, but safe operation still depends on your setup: HTTPS, protecting your secrets, keeping the image updated, and backing up your database. See [SECURITY.md](SECURITY.md) for the details.

## License

See [LICENSE](LICENSE).
