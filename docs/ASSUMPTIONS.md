# Assumptions

Every assumption made while building, in one place. The README lists the ones a reviewer needs first.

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
- Admin actions are recorded as events too: `ADMIN_CONTACT_UPDATED` and `ADMIN_TASK_CLOSED` are two event types added beyond the spec's list.
- A failed send drops off Needs attention once its fallback or a later message reached the same contact, or the student left that stage.
- Fast-forward runs send retries at their own times on the way, but jobs only once at the end, so a big jump shows the retry-then-fallback story without creating a backlog of reminders.
- The question tree editor has a visual tab (question cards, option chips, a "show only if" rule builder) and a JSON tab over the same data. It validates on every edit in the browser with the same function the server runs again on publish. The visual rule builder handles one group of rules (all or any); a mixed condition is edited in the JSON tab.
- Escalating an unreachable parent creates the task only (no extra email): the CRO already gets that round's reminder email and the task shows in Needs attention. The reminder schedule carries on, so messages resume as soon as a contact is fixed.
- Template variables are checked against a per-template list. `{{context}}` exists only for the escalation email.
- Zero-touch counts any `ADMIN_` event (pause, resend, reassign, contact fix, task close) as a touch.
- The clock bar sets an exact time of day (hh:mm:ss, AM/PM) instead of fixed +1/+4 hour steps. The clock only moves forward, so a time that has already passed today means tomorrow.
- The CROs page is a view inside the admin panel (one shared login), not a separate CRO login. CROs are still notified by email.
