# Alcovia onboarding engine: build spec

Dec 15, 2026 @Romit Gabani

## Goal and constraints

Build an engine that takes a student from "paid" (or "trial granted") to "actively using the app" with no human chasing, plus an admin panel to configure, watch and step in. This is a take-home for Alcovia's Founding Engineer role, graded mostly on reliability and judgment, not volume.

This doc is the build spec for a coding agent. Follow the decisions as written. Where something is not covered, pick the simplest option and add one line to the README under "Assumptions".

Five rules that every piece of code must respect:

1. **Idempotent.** The same event never starts onboarding twice, and no one gets the same message twice.
2. **Restart-safe.** All pending work lives in Postgres. Killing the server at any moment loses nothing.
3. **Quiet hours.** Messages go out only between 8:00 AM and 8:00 PM IST, wherever the server runs. A message due at night goes at 8:00 AM, never skipped.
4. **Nothing fails silently.** A failed send is retried, falls back to another channel where sensible, and shows up in the admin panel.
5. **Stage matches reality.** The stage shown in the admin panel is the one column the engine itself acts on.

Scope of the build: Stages 1 to 4 end to end, a working slice of Stage 5, a minimal admin panel, a way to fast-forward time, and a half-page README. Payments, SMS, WhatsApp and email are mocked. One Stage 6 example (study log nudge) is built last, only if everything else works.

## Decisions already made

These are settled. Do not reopen them while building.

| Area | Decision | Why |
| --- | --- | --- |
| Entry | A student enters on a payment success webhook or an admin trial grant. Both create the same event shape and run the same code path. | The brief requires identical behaviour. |
| Duplicate entry | Every event has a unique idempotency key. A repeat insert hits the unique index and does nothing. | Covers duplicate webhooks, retries and double clicks. |
| CRO assignment | At entry the system picks the CRO with the fewest non-active students. An admin can reassign. | Keeps entry zero-touch. |
| Reminders | Every 4 hours to the parent and the CRO, until the stage's goal is met. | From the brief. |
| Reminder interval | The next reminder is counted from when the previous one was actually due to send, after any quiet-hours shift. | Stops reminders piling up at 8 AM. |
| Maximum | 6 reminders, about two days. Then stop messaging the parent and create a "call the parent" task for the CRO with context. | Six ignored messages means text is not working. A call is the next step. |
| After escalation | The stage does not change. The student shows an "escalated" badge. If the parent acts later, the flow continues and the task closes itself. | The stage must keep matching reality. |
| Quiet hours | Apply to every outgoing message, including the first one after a late-night payment. | One rule, no exceptions to explain. Listed as an assumption in the README. |
| Phone channel | WhatsApp first. If it fails after retries, fall back to SMS. | Satisfies "falls back where sensible". |
| Email | Sent in parallel with the phone message. A bounce has no fallback and goes to Needs attention. | The brief asks for phone and email. |
| CRO channel | Email, plus everything is visible in the admin panel. | Simplest for v1. |
| Install detection | The student's first successful login is the proof of install. | A sideloaded APK gives no install signal. A login is seen by our server directly. |
| Question engine | Rules only. No LLM in the path that picks questions. | "Never contradict" is a hard guarantee that rules can be tested for. |
| LLM use | Not built in v1. Mentioned in the Loom: summarising answers for the CRO, drafting message templates. | Places where a mistake is harmless. |
| Stage 6 | Only the study log nudge is built: student first, then parent. The rest is explained in the Loom. | Time box. |
| Config | Interval, quiet hours, maximum, templates and the question tree are rows in Postgres, read at run time. | Editable without a deploy. |

## Architecture

One Next.js app, one worker loop, one Postgres database. The API never sends a message: it records what happened and schedules a job. The worker picks up due jobs and does all the sending. Postgres is the only place state lives.

**Stack:** Next.js (App Router, TypeScript), tRPC, Prisma, Postgres, Tailwind with shadcn/ui components, Luxon for timezone math, Zod for input validation, Vitest for the few tests that matter.

```text
Razorpay webhook (mock) --+
Admin panel (tRPC) -------+--> applyEvent() --> Postgres <-- tick() --> channel adapters (mock)
Parent form (tRPC) -------+     one transaction             scheduler + sender
Student app (tRPC) -------+
```

| Part | What it does | Where it lives |
| --- | --- | --- |
| tRPC routers | Admin panel, parent form and student app calls. Three routers: `admin` (password protected), `parentForm` and `studentApp` (token protected). | `src/server/routers/` |
| Webhook route | `POST /api/webhooks/razorpay`. A plain Next.js route handler, because an outside service cannot call tRPC. Verifies the HMAC signature, then calls `applyEvent`. | `src/app/api/webhooks/razorpay/route.ts` |
| Engine | Pure functions with no HTTP in them: `applyEvent`, `runDueJobs`, `sendQueuedMessages`, `nextAllowedTime`, `nextQuestion`. Everything else calls these. | `src/server/engine/` |
| Tick | `tick()` runs `runDueJobs` then `sendQueuedMessages` until nothing is left. It is safe to run at any time and from several places at once. | `src/server/engine/tick.ts` |
| Worker | A separate process that calls `tick()` every 5 seconds: `npm run worker`. | `src/worker.ts` |
| Tick endpoint | `POST /api/tick` calls the same `tick()`. Used by the fast-forward buttons, and by a cron on hosts that cannot run a long-lived process. | `src/app/api/tick/route.ts` |
| Channel adapters | One interface: `send({ key, to, body }) => { ok, permanent?, error?, providerId? }`. Three mock implementations. Going live means swapping an adapter, not touching the flow. | `src/server/channels/` |
| Clock | `now()` returns real time plus an offset stored in Postgres. No engine code calls `new Date()` directly. | `src/server/clock.ts` |

**Why a database-backed job table and not a queue or Temporal:** at this scale, Postgres already gives durable scheduling (`due_at`), safe concurrent claiming (`FOR UPDATE SKIP LOCKED`) and exactly-once effects (unique keys inside one transaction). It is one moving part an ops person can inspect with a SQL query. A queue or workflow engine is the answer to "what breaks at 10,000 students", not to v1.

**Admin auth:** one shared password from an env var, stored in an HTTP-only cookie. Real auth is a v1 cut.

**Hosting:** Railway or Render with a web service, a worker service and Postgres. If the host cannot run the worker, point a cron at `/api/tick`.

## Database schema

Four tables carry the design: `Student` holds the stage, `Event` makes entry idempotent, `Job` is the durable schedule, and `Message` is the outbox and the notification history in one. All timestamps are stored in UTC. IST only appears when computing quiet hours and when rendering.

```prisma
enum Stage { AWAITING_PARENT_FORM AWAITING_FIRST_LOGIN ONBOARDING_QUESTIONS ACTIVE }
enum Source { PAYMENT TRIAL }
enum JobKind { REMINDER STUDY_LOG_CHECK }
enum JobStatus { PENDING DONE CANCELLED }
enum Recipient { PARENT STUDENT CRO }
enum Channel { WHATSAPP SMS EMAIL }
enum MessageStatus { QUEUED SENDING SENT FAILED CANCELLED }
enum LinkPurpose { PARENT_FORM STUDENT_APP }
enum TaskStatus { OPEN DONE }
enum TreeStatus { DRAFT PUBLISHED ARCHIVED }

model Cro {
  id    String @id @default(cuid())
  name  String
  email String
  phone String?
}

model Student {
  id             String   @id @default(cuid())
  name           String
  parentName     String
  parentPhone    String
  parentEmail    String
  studentPhone   String?            // filled by the parent form, optional
  formData       Json?              // everything else the parent submitted
  source         Source
  croId          String
  stage          Stage    @default(AWAITING_PARENT_FORM)
  stageEnteredAt DateTime           // drives "stuck for how long"
  paused         Boolean  @default(false)
  phoneInvalid   Boolean  @default(false)
  emailInvalid   Boolean  @default(false)
  treeId         String?            // question tree version pinned at first login
  createdAt      DateTime
  @@index([stage])
}

model Event {                        // append-only, also the audit timeline
  id             String   @id @default(cuid())
  studentId      String?
  type           String             // see event types below
  idempotencyKey String   @unique   // the duplicate guard
  payload        Json
  createdAt      DateTime
  @@index([studentId, createdAt])
}

model Job {                          // the durable schedule
  id        String    @id @default(cuid())
  studentId String
  kind      JobKind
  stage     Stage                   // stage this job belongs to
  sequence  Int                     // 0 = first message, 1..N = reminders
  dueAt     DateTime
  status    JobStatus @default(PENDING)
  dedupeKey String    @unique       // "{studentId}:{stage}:{sequence}"
  ranAt     DateTime?
  createdAt DateTime
  @@index([status, dueAt])
}

model Message {                      // outbox + notification history
  id            String        @id @default(cuid())
  studentId     String
  jobId         String?
  stage         Stage
  recipient     Recipient
  channel       Channel
  toAddress     String
  templateKey   String
  body          String              // rendered text, exactly what was sent
  dedupeKey     String        @unique
  status        MessageStatus @default(QUEUED)
  attempts      Int           @default(0)
  nextAttemptAt DateTime
  lockedAt      DateTime?           // set when status becomes SENDING
  lastError     String?
  providerId    String?
  fallbackOfId  String?             // the failed message this one replaces
  manual        Boolean       @default(false) // admin resend
  createdAt     DateTime
  sentAt        DateTime?
  @@index([status, nextAttemptAt])
  @@index([studentId, createdAt])
}

model Link {
  id        String      @id @default(uuid())
  studentId String
  purpose   LinkPurpose
  expiresAt DateTime
  usedAt    DateTime?
  revokedAt DateTime?
  createdAt DateTime
  @@unique([studentId, purpose])   // one live link per purpose; resend reuses it
}

model CroTask {                      // escalations
  id        String     @id @default(cuid())
  studentId String
  croId     String
  kind      String                 // CALL_PARENT, CALL_ABOUT_APP, INACTIVE_STUDENT
  context   String                 // human-readable: what was sent, when, what failed
  status    TaskStatus @default(OPEN)
  dedupeKey String     @unique     // "{studentId}:{stage}:{kind}"
  createdAt DateTime
  closedAt  DateTime?
}

model Settings {                     // single row, id = 1
  id                      Int    @id @default(1)
  reminderIntervalMinutes Int    @default(240)
  maxReminders            Int    @default(6)
  windowStart             String @default("08:00")
  windowEnd               String @default("20:00")
  timezone                String @default("Asia/Kolkata")
  linkExpiryDays          Int    @default(7)
  sendMaxAttempts         Int    @default(3)
  stuckAfterHours         Int    @default(24)
  studyLogCheckTime       String @default("17:00")
  parentNudgeDelayMinutes Int    @default(120)
  clockOffsetMs           BigInt @default(0)   // fast-forward
}

model Template {
  key     String @id               // PARENT_FORM_LINK, PARENT_FORM_REMINDER, ...
  subject String?
  body    String                   // "Hi {{parentName}}, ... {{link}}"
}

model QuestionTree {
  id          String     @id @default(cuid())
  version     Int        @unique
  status      TreeStatus @default(DRAFT)
  definition  Json
  publishedAt DateTime?
}

model Answer {
  id         String   @id @default(cuid())
  studentId  String
  treeId     String
  questionId String
  value      String
  answeredAt DateTime
  @@unique([studentId, questionId])
}

model StudyLog {
  id        String   @id @default(cuid())
  studentId String
  logDate   String                 // IST calendar date, "2026-12-15"
  createdAt DateTime
  @@unique([studentId, logDate])
}
```

Add the obvious relations. Do not use `@default(now())` or `@updatedAt` on engine tables: every timestamp comes from the app clock so fast-forward works.

**Key formats.** These unique keys are what make the system idempotent, so build them exactly this way.

| Key | Format | Stops |
| --- | --- | --- |
| `Event.idempotencyKey` for a payment | `razorpay:{payment_id}` | Duplicate and retried webhooks |
| `Event.idempotencyKey` for a trial | `trial:{requestId}`, where the admin form generates `requestId` once when it opens | An admin clicking twice |
| `Event.idempotencyKey` for stage events | `{studentId}:FORM_SUBMITTED`, `{studentId}:FIRST_LOGIN`, `{studentId}:ONBOARDING_COMPLETED` | Double form submits and repeat logins |
| `Job.dedupeKey` | `{studentId}:{stage}:{sequence}` | Scheduling the same reminder twice |
| `Message.dedupeKey` | `{studentId}:{stage}:{sequence}:{recipient}:{channel}` | Sending the same reminder twice |
| `Message.dedupeKey` for a manual resend | `manual:{eventId}:{recipient}:{channel}` | A double click on Resend |

**Event types:** `PAYMENT_SUCCEEDED`, `TRIAL_GRANTED`, `FORM_SUBMITTED`, `FIRST_LOGIN`, `ONBOARDING_COMPLETED`, `STUDY_LOG_SUBMITTED`, `ADMIN_PAUSED`, `ADMIN_RESUMED`, `ADMIN_RESEND`, `ADMIN_REASSIGNED`.

**Assumption about the payment webhook:** the Razorpay payload carries the student name, parent name, parent phone and parent email in its `notes`. The mock sends them that way.

## Core logic

Three functions do all the work: `applyEvent` changes stage, `runDueJobs` decides what to send, and `sendQueuedMessages` delivers it. The first two only write to Postgres, so each runs as one transaction and a crash simply rolls back.

### Stages and transitions

| From | Event | To | On entering the new stage |
| --- | --- | --- | --- |
| (none) | `PAYMENT_SUCCEEDED` or `TRIAL_GRANTED` | `AWAITING_PARENT_FORM` | Create student, assign CRO, create `PARENT_FORM` link, schedule job sequence 0 |
| `AWAITING_PARENT_FORM` | `FORM_SUBMITTED` | `AWAITING_FIRST_LOGIN` | Create `STUDENT_APP` link, schedule job sequence 0 |
| `AWAITING_FIRST_LOGIN` | `FIRST_LOGIN` | `ONBOARDING_QUESTIONS` | Pin the published question tree. No job. |
| `ONBOARDING_QUESTIONS` | `ONBOARDING_COMPLETED` | `ACTIVE` | Schedule the first study log check |

### applyEvent(event)

This is the only function allowed to write `Student.stage`. One transaction:

1. Insert the `Event` row. On a unique-key violation, return `{ duplicate: true }` and do nothing else.
2. For an entry event, create the student and continue at step 5.
3. Lock the student row with `SELECT ... FOR UPDATE`. If the current stage is not the "From" stage for this event, keep the event row for the audit trail and return without a transition.
4. Update `stage` and `stageEnteredAt`. Mark the student's `PENDING` jobs as `CANCELLED`, their `QUEUED` messages for the old stage as `CANCELLED`, and their `OPEN` tasks as `DONE`.
5. Insert the new stage's job with `sequence = 0` and `dueAt = nextAllowedTime(now())`.

After the transaction commits, the caller runs `tick()` once so the first message goes out right away when inside the send window.

### runDueJobs()

Loop until no job is found. Each job is one transaction:

1. Claim one job with raw SQL: `status = PENDING`, `dueAt <= now()`, student not paused, `FOR UPDATE OF job SKIP LOCKED`. Paused students are skipped, so their jobs wait and run on resume.
2. If the student's stage is not the job's stage, mark it `CANCELLED`.
3. If `now()` is outside the send window, set `dueAt = nextAllowedTime(now())` and leave it `PENDING`. Settings are read fresh here, so a config change applies to the next job.
4. If `sequence > maxReminders`, escalate: insert a `CroTask` with context (how many messages, on which channels, since when, any failures), queue one escalation email to the CRO, mark the job `DONE`. Do not schedule another job.
5. Otherwise render the templates and insert the `Message` rows with `skipDuplicates`, insert the next job with `sequence + 1` and `dueAt = nextAllowedTime(now() + interval)`, and mark this job `DONE`.

Who gets what:

| Stage | Sequence 0 | Sequence 1 to max |
| --- | --- | --- |
| `AWAITING_PARENT_FORM` | Parent: WhatsApp + email with the form link. CRO: email "new student". | Parent: WhatsApp + email reminder with the same link. CRO: email reminder. |
| `AWAITING_FIRST_LOGIN` | Parent: WhatsApp + email with the app link. Student: WhatsApp, if a number was given. | Same recipients, reminder template. CRO: email reminder. |

### sendQueuedMessages()

This is the only code that calls a channel adapter.

1. **Recover.** Any message stuck in `SENDING` with `lockedAt` older than 2 minutes goes back to `QUEUED`.
2. **Claim.** In one transaction, select `QUEUED` messages with `nextAttemptAt <= now()` using `FOR UPDATE SKIP LOCKED`. For each: if the student's stage has moved on, mark `CANCELLED`. If the student is paused, skip. If outside the send window, set `nextAttemptAt = nextAllowedTime(now())`. Otherwise set `SENDING`, `lockedAt`, and `attempts + 1`. Commit.
3. **Send.** Call `adapter.send({ key: dedupeKey, to, body })` outside any transaction.
4. **Record.** On success: `SENT` and `sentAt`. On a temporary failure with attempts left: back to `QUEUED` with backoff of 1, 5, then 15 minutes, and `lastError` saved. On a permanent failure or no attempts left: `FAILED`.
5. **Fall back.** When a WhatsApp message becomes `FAILED`, insert the same message on SMS with `fallbackOfId` set. If the failure was "invalid number", skip the fallback and set `phoneInvalid`. A bounced email sets `emailInvalid`. Every `FAILED` message appears in Needs attention.

Messages with `manual = true` skip the stage and pause checks. They still respect quiet hours.

**The one honest gap:** if the process dies after the provider accepted a message but before step 4, we cannot know it was sent. Step 1 retries it with the same `key`. That prevents a duplicate only if the provider treats the key as an idempotency key. State this in the README and the Loom.

### Mock channel adapters

Mocks succeed by default. Magic values make failures demoable:

| Input | Behaviour |
| --- | --- |
| Phone ending in `0000` | Permanent failure, "invalid number" |
| Phone ending in `1111` | WhatsApp fails every time with a temporary error, SMS succeeds. Shows retry then fallback. |
| Email containing `bounce` | Permanent failure, "bounced" |

### Quiet hours

`nextAllowedTime(t, settings)` converts `t` to `settings.timezone` with Luxon. Inside the window it returns `t`. Before `windowStart` it returns today at `windowStart`. At or after `windowEnd` it returns tomorrow at `windowStart`. It is applied twice on purpose: when a job is scheduled, and again when a job or message is about to run, in case settings changed.

### Clock and fast-forward

`now()` is real time plus `Settings.clockOffsetMs`. The admin panel has three buttons: +1 hour, +4 hours, and "jump to next due job". Each one increases the offset and then calls `tick()`. The clock only moves forward. A large jump produces one reminder per student, not a backlog, because each next job is scheduled relative to `now()`.

### Secure links

- Token: `{link.id}.{base64url(HMAC_SHA256(LINK_SECRET, link.id))}`. `link.id` is a random UUID. Nothing secret is stored, and reminders can rebuild the same URL.
- Validation: recompute the HMAC with a timing-safe compare, load the `Link`, check purpose, `expiresAt`, `revokedAt`, and for the parent form `usedAt`.
- URLs: `/f/{token}` for the parent form, `/app/{token}` for the mock student app.
- Token-protected tRPC procedures take the token and resolve the student from it. They never accept a student id from the client, and they return only that student's first name and form fields.
- The parent link expires after `linkExpiryDays` (7) and is single-use: submitting sets `usedAt` in the same transaction as `FORM_SUBMITTED`. An admin resend on an expired link extends the expiry.
- The student app link lasts 30 days and is reusable. In the mock app, pressing "Log in" records `FIRST_LOGIN`. In production this would be phone OTP, with the server recording the first successful login.

### Admin overrides

- **Pause / resume:** flips `Student.paused` and records an event. Nothing is cancelled. Jobs and messages wait.
- **Resend:** records `ADMIN_RESEND`, then queues the current stage's sequence 0 messages again with `manual:` keys. The reminder schedule is not touched.
- **Grant trial:** calls `applyEvent` with `TRIAL_GRANTED`.

### Stage 6: study log nudge (build last)

On entering `ACTIVE`, schedule a `STUDY_LOG_CHECK` job at the next `studyLogCheckTime` IST with key `{studentId}:studylog:{date}:0`. When it runs: if there is no `StudyLog` for today, nudge the student and schedule step 1 after `parentNudgeDelayMinutes`. Step 1 nudges the parent if there is still no log. Every step 0 also schedules tomorrow's check.

## Question decision model

The tree is an ordered list of questions, each with an optional `showIf` condition on earlier answers. The next question is the first unanswered one whose condition is true. A question can only appear when the answers it depends on allow it, so a contradiction is impossible by construction, not by careful authoring.

```json
{
  "questions": [
    { "id": "grade", "text": "Which class are you in?",
      "options": ["8", "9", "10", "11", "12"] },
    { "id": "exam_prep", "text": "Are you preparing for a competitive exam?",
      "options": ["yes", "no"] },
    { "id": "which_exam", "text": "Which exam?",
      "options": ["JEE", "NEET", "CLAT", "Other"],
      "showIf": { "all": [{ "q": "exam_prep", "op": "eq", "value": "yes" }] } },
    { "id": "business_interest", "text": "Do you want to start a business?",
      "options": ["yes", "no", "not sure"] }
  ],
  "content": [
    { "id": "exam_planner", "title": "Your exam study planner",
      "showIf": { "all": [{ "q": "exam_prep", "op": "eq", "value": "yes" }] } }
  ]
}
```

- **Conditions:** `all` or `any` of `{ q, op, value }`, with `op` one of `eq`, `neq`, `in`. A condition on an unanswered question is false.
- **`nextQuestion(definition, answers)`:** a pure function. Returns the first question in order that is unanswered and whose `showIf` passes, or `null` when onboarding is complete. `null` triggers `ONBOARDING_COMPLETED`.
- **`visibleContent(definition, answers)`:** the same check over `content`. The "what to show" screen after onboarding uses it.
- **Server-side enforcement:** `studentApp.answer` rejects any `questionId` that is not the current `nextQuestion`, and any value not in its options. The client cannot skip ahead or answer a hidden question.
- **Publish validation:** ids are unique, every `showIf` refers only to questions that come earlier in the list, and every `value` is one of that question's options. A tree that fails cannot be published. The "earlier only" rule is what rules out loops and dead ends.
- **Versioning:** publishing creates a new `QuestionTree` row and archives the old one. A student's tree is pinned at first login, so a publish mid-onboarding cannot contradict answers already given.
- **Editing answers:** not supported in v1. An answer is final once given.
- **Admin editor for v1:** a JSON text area, a Validate button that lists errors, a Publish button, and a simulator that lets the admin click through the tree as a student would.

Seed the tree above so the demo can show "no" to exam prep skipping the exam question.

## Pages

Seven admin pages and two public ones. Plain tables and forms are enough: an ops person should be able to run this without asking an engineer, and that matters more than polish.

| Route | Who | What it shows and does |
| --- | --- | --- |
| `/admin` | Admin | Pipeline: one row per student with stage, time in stage, CRO, next action due, and badges for paused, escalated and failed sends. Filter by stage. "Grant trial" button. |
| `/admin/students/[id]` | Admin | Event timeline, full notification history (time, recipient, channel, template, status, attempts, error, body), pending jobs, open tasks. Buttons: pause or resume, resend current step, reassign CRO. |
| `/admin/attention` | Admin | Needs attention: failed sends, bounced emails, invalid numbers, open CRO tasks, and students in a stage longer than `stuckAfterHours`. |
| `/admin/outbox` | Admin | Every message across all students, newest first. This is the "what would have been sent" view. |
| `/admin/config` | Admin | Settings form (interval, quiet hours, maximum reminders, retries), message templates, and the question tree editor with validate, simulate and publish. |
| `/admin/simulate` | Admin | Fire a mock Razorpay webhook with editable parent details. A "send the same webhook again" button proves idempotency. |
| `/admin/login` | Admin | Password form. |
| `/f/[token]` | Parent | Onboarding form: student phone (optional), class, school. Shows "already submitted" or "link expired" when that applies. |
| `/app/[token]` | Student | Mock student app: log in, answer questions one at a time, see matching content, submit today's study log. |

Every admin page has a clock bar at the top showing the simulated IST time, with the +1 hour, +4 hours and "jump to next due job" buttons.

The Needs attention list and the badges are computed by queries over `Message`, `CroTask` and `Student`. They are not stored flags, so they cannot drift from the data.

## Commit plan

Fifteen commits, in order. After each one the app runs and the tests pass. The deadline is 8:00 PM IST on 15 December, so a working Stages 1 to 4 beats a half-built everything: if time runs short, drop from the bottom.

**Test setup.** Vitest against a real Postgres test database, not mocks, because the unique indexes and `SKIP LOCKED` are the things under test. Truncate all tables before each test. Tests control time by writing `Settings.clockOffsetMs` through a `setNow()` helper. Tests marked **must** guard the 30% reliability score and are not optional. For UI commits, check by hand.

| # | Commit | What it contains | Tests |
| --- | --- | --- | --- |
| 1 | `chore: scaffold` | Next.js, TypeScript, Tailwind, shadcn/ui, tRPC, Prisma, Vitest, a Postgres `docker-compose.yml`, `.env.example`. | `npm run build` passes. One smoke test calls a tRPC health procedure. |
| 2 | `feat(db): schema, seed, clock` | Full Prisma schema and migration. Seed: 2 CROs, settings row, templates, published question tree. `clock.ts`. | Seed run twice leaves one settings row and no duplicate templates. `now()` equals real time plus the offset. |
| 3 | `feat(engine): quiet hours` | `nextAllowedTime(t, settings)`. | **Must.** 10:00 PM returns 8:00 AM next day. 7:59 AM returns 8:00 AM same day. 7:59 PM unchanged. 8:00 PM returns 8:00 AM next day. A custom window (9:00 to 18:00) is respected. The whole file passes with `TZ=America/New_York`. |
| 4 | `feat(engine): applyEvent and entry` | `applyEvent` for `PAYMENT_SUCCEEDED` and `TRIAL_GRANTED`: student, CRO assignment, parent link, job 0. | **Must.** Same key twice gives one student, one link, one job. Ten concurrent calls with the same key give one student. The CRO with fewer students is chosen. An entry at 11:00 PM gives a job due at 8:00 AM. |
| 5 | `feat(engine): scheduler` | `runDueJobs`: messages, next job, quiet-hours recheck, maximum, escalation, pause, stale jobs. | **Must.** A due job creates the expected message rows and one next job at +4 hours. Running it twice adds nothing. Two concurrent runs create one set of messages. A job run outside the window is moved, with no messages. Sequence 7 creates one `CroTask`, one CRO message and no next job. A paused student's job is left pending. A job for an old stage is cancelled. |
| 6 | `feat(engine): sender, tick, worker` | Mock adapters, `sendQueuedMessages`, backoff, fallback, recovery, `tick()`, `worker.ts`, `/api/tick`. | **Must.** Success gives `SENT`. A temporary failure requeues with waits of 1, 5, then 15 minutes. After 3 attempts: `FAILED` plus one SMS fallback row. Invalid number: `FAILED`, `phoneInvalid` set, no fallback. Bounce sets `emailInvalid`. A message stuck in `SENDING` for over 2 minutes is retried. A message due at 9:00 PM waits until 8:00 AM. Two concurrent `tick()` calls invoke the adapter once per message. |
| 7 | `feat(entry): webhook, trial, admin auth` | `/api/webhooks/razorpay` with signature check, `admin.grantTrial`, password login, protected `admin` router. | **Must.** A bad signature returns 401 and writes nothing. The same webhook twice returns 200 both times and creates one student. `grantTrial` with the same `requestId` twice creates one student. Admin procedures fail without the cookie. |
| 8 | `feat(admin): read views and clock` | Pipeline, student detail, outbox, clock bar, `/admin/simulate`. | **Must:** the demo scenario as an engine test. Entry at 6:00 PM sends at 6:00 PM, the next reminder is due at 8:00 AM, and the one after at 12:00 PM. "Jump to next due job" lands exactly on the earliest `dueAt`. A jump of 3 days produces one reminder per student. |
| 9 | `feat(form): links and parent form` | Token sign and verify, `/f/[token]`, `FORM_SUBMITTED`, app link messages. | **Must.** A tampered token is rejected. An expired token is rejected. A used link shows "already submitted". The procedure returns only the token's own student. Submitting twice gives one transition. Submitting cancels the pending form reminder and queues app link messages, including the student's number when given. |
| 10 | `feat(app): first login` | `/app/[token]`, `FIRST_LOGIN`, reminders for the app stage. | First login moves the stage once. A second login changes nothing. No reminders after login. Reaching the maximum without login creates one `CALL_ABOUT_APP` task. |
| 11 | `feat(questions): decision model` | `nextQuestion`, `visibleContent`, `validateTree`, the student question flow, `ONBOARDING_COMPLETED`. | **Must.** Walk every possible answer path of the seeded tree and assert that no shown question or content has a false `showIf`. "No" to exam prep never yields "Which exam?". Validation rejects a forward reference, a duplicate id and an unknown option value. The server rejects an answer to any question other than the current one. The last answer moves the stage to `ACTIVE`. |
| 12 | `feat(admin): overrides and config` | Pause, resume, resend, reassign, settings form, templates, tree editor with simulate and publish, Needs attention. | Pause stops sends, resume sends the due message once. Resend with the same `requestId` twice queues one set and leaves the job schedule unchanged. A changed interval applies to the next job scheduled. An invalid tree cannot be published. A student mid-onboarding keeps the old tree after a publish. Needs attention returns failed sends, invalid contacts, open tasks and stuck students. |
| 13 | `test: full journey and crash recovery` | No product code. | **Must.** One test drives a student from payment to `ACTIVE` using only events and the clock, and asserts the exact message list. A second test throws inside the `runDueJobs` transaction, runs it again, and asserts one set of messages. Final assertion on both: no two messages share a `dedupeKey` shape. |
| 14 | `docs: README` | How to run, the assumptions, the v1 cuts, the one honest gap. Half a page. | Follow the README on a clean clone. |
| 15 | `feat(stage6): study log nudge` | Only if 1 to 14 are done. `STUDY_LOG_CHECK` job and the mock app's "submit log" button. | No log: the student is nudged, then the parent after the delay. A log submitted in between means no parent nudge. Tomorrow's check is scheduled exactly once. |

**CI.** Commit 1 also adds one GitHub Actions workflow, `.github/workflows/ci.yml`, that runs on every push and pull request. It starts a Postgres service container, then runs these steps in order: `npm ci`, `prisma migrate deploy`, lint, `tsc --noEmit`, `vitest run`, `next build`. The test job also sets `TZ=America/New_York`, so the quiet-hours tests always run on a non-IST machine. There is no deploy step in v1: the host deploys from the main branch on its own.

## Acceptance checks

The build is done when each of these passes by hand in the admin panel. The first five also get automated tests, because they are 30% of the grade.

- [ ] Firing the same payment webhook twice creates one student, one job and one set of messages.
- [ ] Submitting the grant-trial form twice quickly creates one student.
- [ ] `nextAllowedTime`: 10:00 PM IST returns 8:00 AM the next day; 7:59 AM returns 8:00 AM the same day; 7:59 PM is unchanged; 8:00 PM returns 8:00 AM the next day. The tests pass with the process timezone set to `America/New_York`.
- [ ] Running `tick()` twice in a row, or from two processes at once, sends nothing twice.
- [ ] Killing the worker mid-run and restarting it loses no student and duplicates no message.
- [ ] A payment at 6:00 PM IST: first message at 6:00 PM, the 10:00 PM reminder is held, it goes out at 8:00 AM, and the next one is due at 12:00 PM.
- [ ] After 6 reminders with no form, the parent gets no more messages, the CRO has an open "call the parent" task, and the student shows as escalated in the same stage.
- [ ] Submitting the parent form cancels the pending form reminder and queues the app link at once.
- [ ] Opening another student's data with a valid token for a different student is impossible. An expired or tampered token shows an error page.
- [ ] A parent phone ending in `1111` shows WhatsApp retries, then a `FAILED` row, then an SMS fallback that is `SENT`. A phone ending in `0000` appears in Needs attention.
- [ ] Pausing a student stops all messages. Resuming sends the next due one without duplicates.
- [ ] Answering "no" to exam prep never shows the "Which exam?" question or the exam planner content.
- [ ] Changing the interval to 2 hours in the config page applies to every reminder scheduled after that, with no restart.
- [ ] Publishing an edited question tree changes what a new student sees, with no deploy.

## Left out of v1

These are deliberate cuts. List them in the README so the reviewer sees they were choices.

| Cut | What v1 does instead |
| --- | --- |
| Real providers and delivery receipts | Mock adapters return success or failure at send time. Real receipts (delivered, read, bounced later) would arrive by webhook and go through the same event path. |
| Real admin auth and roles | One shared password. |
| Real student login | A tokenised link and a "Log in" button stand in for phone OTP. |
| Visual question tree editor | JSON editor with validation and a simulator. |
| LLM features | None. Candidates: answer summary for the CRO, template drafting. |
| Stage 6 beyond the study log nudge | Missed sessions and repeated inactivity are explained in the Loom. They reuse the same job and message tables. |
| Per-parent quiet hours and timezones | One global window. The setting is read in one function, so per-parent is a small change. |
| Editing an onboarding answer | Answers are final. |

## Parked edge cases

Not decided yet. Do not build handling for these. If the code hits one, take the simplest safe path and note it in the README.

1. A student is on a trial and then the parent pays. Two different events for the same student.

## What breaks first at 10x

Three things, in the order they would hurt:

1. **The sender is serial.** One loop sending one message at a time is limited by provider latency. The fix is several workers, which `SKIP LOCKED` already allows, plus per-channel rate limits.
2. **Everything fires at 8:00 AM.** Every reminder held overnight becomes due in the same minute. The fix is to spread held jobs over the first 30 minutes.
3. **CRO noise.** A CRO with 200 students gets a reminder email per student every 4 hours. The fix is one digest per CRO.

Polling Postgres every 5 seconds is fine well past 10,000 students with the `(status, dueAt)` index.

## Metrics that say it is working

- Time from payment to form submitted, and from form submitted to first login (median and 90th percentile).
- Share of students who reach `ACTIVE` with zero admin overrides. This is the "zero-touch" number.
- Share of students who needed 0, 1 to 3, or 4 or more reminders per stage. It shows whether 4 hours and 6 reminders are the right defaults.
- Escalation rate per stage, and how many escalated students convert after the CRO call.
- Send failure rate and fallback rate per channel.
- Duplicate sends. This must be zero: count messages that share a student, stage, sequence, recipient and channel.

