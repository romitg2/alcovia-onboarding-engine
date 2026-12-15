# Alcovia onboarding engine

Takes a student from "paid" (or "trial granted") to "actively using the app" with no human chasing, plus an admin panel to configure, watch and step in. One Next.js app, one worker loop, one Postgres database. The build spec is in [docs/SPEC.md](docs/SPEC.md).

## Run it

Needs Node 20+, npm and Docker.

```bash
cp .env.example .env        # then change the secrets if you like
docker compose up -d        # Postgres on localhost:5432
npm install
npm run db:migrate          # create the tables
npm run db:seed             # 2 CROs, settings, templates, question tree
npm run dev                 # the app, http://localhost:3000
npm run worker              # in a second terminal: calls tick() every 5 seconds
npm test                    # vitest against a real Postgres test database
npm run e2e                 # Playwright browser tests (first time: npx playwright install chromium)
```

Log in at `/admin` with `ADMIN_PASSWORD`. Fire a payment from **Simulate**, then use the clock bar (+1 hour, +4 hours, jump to next due job) to move time. Parent form and student app links are in the message bodies on the student page and in **Outbox**. On a host that cannot run the worker, point a cron at `POST /api/tick`.

Magic values for the mock providers: a phone ending in `1111` fails on WhatsApp and falls back to SMS, a phone ending in `0000` is an invalid number, an email containing `bounce` bounces.

## How it works

`applyEvent` is the only code that changes a student's stage. `runDueJobs` decides what to send. `sendQueuedMessages` is the only code that calls a channel. All three keep their state in Postgres, claim work with `FOR UPDATE SKIP LOCKED`, and rely on unique keys, so running them twice or from two processes sends nothing twice, and killing the worker loses nothing. No engine code reads the real clock: it uses `now()` from `src/server/clock.ts`, which is how fast-forward works.

## Assumptions

- Quiet hours (8:00 AM to 8:00 PM IST) apply to every message, including the first one after a late-night payment.
- The Razorpay webhook is a `payment.captured` event with the student name, parent name, phone and email in the payment's `notes`.
- The next reminder is scheduled from the moment the previous one actually ran. Escalation happens at sequence `maxReminders + 1`.
- A permanent failure on a phone channel means "invalid number", so there is no SMS fallback for it. A contact marked invalid is skipped in later reminders.
- The invalid-phone and bounced-email flags track the parent's contacts only.
- An email's subject is stored as the first line of the message body.
- A resend goes to the family only (not the CRO), still respects quiet hours, and extends an expired link.
- CRO ties go to the lowest id. The parent form's "class" is free text.
- `/api/tick` needs no login. It can only run work that is already due.
- Admin events use keys `admin:{type}:{uuid}` and `resend:{requestId}`.
- Parked edge case (trial, then payment): the two events have different keys, so today they create two students.
- Next.js `cacheComponents` is off (every page reads through tRPC, nothing to cache). Prisma is pinned to v6. Local and CI Postgres use passwordless trust auth, bound to localhost.
- Study log nudge: a check runs daily at 5:00 PM IST. With no student phone on file, the student nudge is skipped and the parent is still told after the delay. The nudge reuses the 30-day app link.
- A large fast-forward can make a send that is in flight look stuck. That only matters in the demo.

## Left out of v1 (on purpose)

| Cut | What v1 does instead |
| --- | --- |
| Real providers and delivery receipts | Mock adapters answer at send time. Real receipts would arrive by webhook through the same event path. |
| Real admin auth and roles | One shared password in an HTTP-only cookie. |
| Real student login | A tokenised link and a "Log in" button stand in for phone OTP. |
| Visual question tree editor | JSON editor with validation and a simulator. |
| LLM features | None. Candidates: answer summary for the CRO, template drafting. |
| Stage 6 beyond the study log nudge | Missed sessions and repeated inactivity would reuse the same job and message tables. |
| Per-parent quiet hours and timezones | One global window, read in one function. |
| Editing an onboarding answer | Answers are final. |

## The one honest gap

If the process dies after a provider accepted a message but before we recorded the result, we cannot know it was sent. After 2 minutes the message is retried with the same `key`. That prevents a duplicate only if the provider treats the key as an idempotency key.
