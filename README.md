# Alcovia onboarding engine

Takes a student from "paid" (or "trial granted") to "actively using the app" with no human chasing, plus an admin panel to configure, watch and step in. One Next.js app, one worker loop, one Postgres database.

**Hosted:** https://web-production-925fd211.up.railway.app/admin (Railway: web service, worker service, Postgres. Config in `.railway/railway.ts`.)

## Run it

Needs Node 20+, npm and Docker.

```bash
cp .env.example .env && docker compose up -d && npm install
npm run db:migrate && npm run db:seed
npm run dev        # the app, http://localhost:3000/admin (password: ADMIN_PASSWORD)
npm run worker     # second terminal: calls tick() every 5 seconds
npm test           # vitest against a real Postgres test database
npm run e2e        # Playwright (first time: npx playwright install chromium)
```

Fire a payment from **Simulate**, then move time with the clock bar. Links for the parent form and the student app are in the message bodies (student page, **Outbox**). Mock providers: a phone ending in `1111` fails on WhatsApp and falls back to SMS, `0000` is an invalid number, an email containing `bounce` bounces.

## How it works

`applyEvent` is the only code that changes a stage, `runDueJobs` decides what to send, `sendQueuedMessages` is the only code that calls a channel. All state is in Postgres, work is claimed with `FOR UPDATE SKIP LOCKED`, and every event, job and message has a unique key, so a retry, a second worker or a restart sends nothing twice and loses nothing.

## Assumptions (full list: [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md))

- **Escalation:** 6 reminders, about two days. Six ignored messages means text is not working, so we stop messaging the parent and give the CRO a "call the parent" task with context. The stage does not change.
- **Unreachable parent:** if the phone is invalid and the email bounced, the CRO task is raised at the next reminder instead of after two silent days.
- **Quiet hours** (8 AM to 8 PM IST) apply to every message, including the first one after a late-night payment.
- **Install detection:** the student's first successful login. A sideloaded APK gives no install signal.
- **Question engine:** rules only. A question can depend only on earlier answers, so a contradiction is impossible by construction. An LLM would only summarise answers for the CRO or draft templates.
- **Razorpay:** a `payment.captured` webhook with the student and parent details in `notes`.
- **Parked:** a trial followed by a payment creates two students today.

## Metrics

The **Metrics** page computes them live: time from payment to form and from form to first login (median, p90), zero-touch share (reached Active with no admin override), reminders needed per stage, escalation rate and conversions after the CRO call, failure and fallback rate per channel, and duplicate sends, which must be zero.

## Left out of v1

Real providers and delivery receipts (mocks answer at send time), real admin auth (one shared password), real student login (a tokenised link stands in for OTP), a drag-and-drop tree canvas (the tree is drawn as a diagram, edited through forms or a JSON tab, with live validation and a simulator), LLM features, Stage 6 beyond the study log nudge, per-parent quiet hours, editing an onboarding answer.

## The one honest gap

If the process dies after a provider accepted a message but before we recorded it, we cannot know it was sent. It is retried after 2 minutes with the same `key`, which prevents a duplicate only if the provider treats that key as an idempotency key.
