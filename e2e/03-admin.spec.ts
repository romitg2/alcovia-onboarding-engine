import { expect, test } from "@playwright/test";
import { advanceHours, firePayment, jumpToNextDueJob, login, openStudent, setClock } from "./helpers";

test.beforeEach(async ({ page }) => {
  await login(page);
});

test("granting a trial with a double click creates one student", async ({ page }) => {
  await page.getByRole("button", { name: "Grant trial" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Starts onboarding exactly like a payment")).toBeVisible();
  await dialog.getByLabel("Student name").fill("Kabir Rao");
  await dialog.getByLabel("Parent name").fill("Dev Rao");
  await dialog.getByLabel("Parent phone").fill("+919898989898");
  await dialog.getByLabel("Parent email").fill("dev@example.com");
  await dialog.getByRole("button", { name: "Start onboarding" }).dblclick();
  await expect(dialog).toHaveCount(0);

  await expect(page.getByRole("link", { name: "Kabir Rao" })).toHaveCount(1);
  await expect(page.getByRole("row", { name: /Kabir Rao/ })).toContainText("Trial");
});

test("a phone ending in 1111 retries on WhatsApp, fails, then falls back to SMS", async ({ page }) => {
  await firePayment(page, {
    paymentId: "pay_e2e_fallback",
    studentName: "Fallback Kid",
    parentPhone: "+919811111111",
  });
  // Attempt 1 failed at once. The retries wait 1, then 5 minutes, and all happen inside this hour.
  await advanceHours(page, 1);

  await openStudent(page, "Fallback Kid");
  const whatsapp = page.getByRole("row", { name: /WHATSAPP/ });
  await expect(whatsapp).toContainText("FAILED");
  await expect(whatsapp).toContainText("WhatsApp provider timeout");
  const sms = page.getByRole("row", { name: /SMS/ });
  await expect(sms).toContainText("fallback");
  await expect(sms).toContainText("SENT");

  // The SMS got through, so this failure does not need anyone's attention.
  await page.goto("/admin/attention");
  await expect(page.getByRole("heading", { name: /Failed sends/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Fallback Kid/ })).toHaveCount(0);
  await page.goto("/admin");
  await expect(page.getByRole("row", { name: /Fallback Kid/ })).not.toContainText("failed sends");
});

test("an invalid number and a bounced email appear in Needs attention", async ({ page }) => {
  await firePayment(page, {
    paymentId: "pay_e2e_invalid",
    studentName: "Invalid Contact",
    parentPhone: "+919800000000",
    parentEmail: "bounce@example.com",
  });
  await page.goto("/admin/attention");
  const row = page.getByRole("listitem").filter({ hasText: "Invalid Contact" });
  await expect(row).toContainText("invalid number: +919800000000");
  await expect(row).toContainText("bounced email: bounce@example.com");

  // The admin corrects both contacts on the student page, then resends.
  await openStudent(page, "Invalid Contact");
  await expect(page.getByText("Invalid phone")).toBeVisible();
  await page.getByLabel("Parent phone").fill("+919812345678");
  await page.getByLabel("Parent email").fill("fixed@example.com");
  await page.getByRole("button", { name: "Save contact" }).click();
  await expect(page.getByText("ADMIN_CONTACT_UPDATED")).toBeVisible();
  await expect(page.getByText("Invalid phone")).toHaveCount(0);
  await expect(page.getByText("Email bounced")).toHaveCount(0);

  await page.getByRole("button", { name: "Resend current step" }).click();
  const resent = page.getByRole("row", { name: /manual resend/ });
  await expect(resent).toHaveCount(2);
  await expect(resent.first()).toContainText("SENT");

  await page.goto("/admin/attention");
  await expect(page.getByRole("listitem").filter({ hasText: "Invalid Contact" })).toHaveCount(0);
});

test("pause holds the reminder, resume sends it once, and resend queues one manual set", async ({ page }) => {
  await firePayment(page, { paymentId: "pay_e2e_pause", studentName: "Pause Test" });
  await openStudent(page, "Pause Test");
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.getByText("Paused", { exact: true })).toBeVisible();

  // The reminder comes due while paused: nothing new is sent.
  await advanceHours(page, 4);
  await advanceHours(page, 1);
  await expect(page.getByRole("row", { name: /PARENT_FORM_REMINDER/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Resume" }).click();
  await expect(page.getByRole("row", { name: /PARENT_FORM_REMINDER/ })).toHaveCount(2); // WhatsApp + email
  await expect(page.getByText("ADMIN_RESUMED")).toBeVisible();

  await page.getByRole("button", { name: "Resend current step" }).dblclick();
  // Either response may land last. What matters is that exactly one set was queued.
  await expect(page.getByText(/Queued 2 messages\.|Already queued\./)).toBeVisible();
  await expect(page.getByRole("row", { name: /manual resend/ })).toHaveCount(2);
  await advanceHours(page, 1);
  await expect(page.getByRole("row", { name: /manual resend/ })).toHaveCount(2);
});

test("six ignored reminders end in an escalated student and a call task for the CRO", async ({ page }) => {
  await firePayment(page, { paymentId: "pay_e2e_escalate", studentName: "Silent Family" });
  await page.goto("/admin");
  const row = page.getByRole("row", { name: /Silent Family/ });
  // Other students have jobs too, so keep jumping until this one escalates.
  for (let i = 0; i < 60 && (await row.getByText("Escalated").count()) === 0; i++) {
    await jumpToNextDueJob(page);
  }
  await expect(row).toContainText("Escalated");
  await expect(row).toContainText("Awaiting parent form");

  await page.goto("/admin/attention");
  const task = page.locator("div").filter({ hasText: /^CALL_PARENT/ }).filter({ hasText: "Silent Family" });
  await expect(task.first()).toContainText("with no response");

  await openStudent(page, "Silent Family");
  // The first message plus exactly 6 reminders reached the parent on WhatsApp.
  await expect(page.getByRole("row", { name: /WHATSAPP.*PARENT_FORM_REMINDER/ })).toHaveCount(6);
  await expect(page.getByRole("row", { name: /CRO_ESCALATION/ })).toHaveCount(1);

  // The CRO made the call: closing the task by hand clears the badge.
  await page.getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByText("ADMIN_TASK_CLOSED")).toBeVisible();
  await expect(page.getByText("Escalated")).toHaveCount(0);
  await page.goto("/admin");
  await expect(page.getByRole("row", { name: /Silent Family/ })).not.toContainText("Escalated");
});

test("the clock can be set to an exact second, and a reminder due in quiet hours waits for 8:00 AM", async ({ page }) => {
  // Whatever day the earlier tests left the clock on, go to 5:59:50 PM and pay.
  await setClock(page, 5, 59, 50, "PM");
  await expect(page.getByTestId("clock-now")).toContainText(/5:59:5\d pm/);
  await expect(page.getByText("Send window open (8:00 AM to 8:00 PM)")).toBeVisible();
  await firePayment(page, { paymentId: "pay_e2e_quiet", studentName: "Quiet Hours" });

  // The first message went out at once. The 4-hour reminder would be about 10 PM: it is already planned for 8 AM.
  await openStudent(page, "Quiet Hours");
  await expect(page.getByRole("row", { name: /PARENT_FORM_LINK/ })).toHaveCount(2);
  await expect(page.getByText(/REMINDER #1 for Awaiting parent form: due .*8:00 am/)).toBeVisible();

  // 10:00:00 PM exactly: quiet hours, and nothing new was sent.
  await setClock(page, 10, 0, 0, "PM");
  await expect(page.getByTestId("clock-now")).toContainText(/10:00:0\d pm/);
  await expect(page.getByText("Quiet hours: messages are held until 8:00 AM")).toBeVisible();
  await expect(page.getByRole("row", { name: /PARENT_FORM_REMINDER/ })).toHaveCount(0);

  // 7:59:59 AM: one second early, still nothing. 8:00:00 AM: the reminder goes out.
  await setClock(page, 7, 59, 59, "AM");
  await expect(page.getByRole("row", { name: /PARENT_FORM_REMINDER/ })).toHaveCount(0);
  await setClock(page, 8, 0, 0, "AM");
  await expect(page.getByRole("row", { name: /PARENT_FORM_REMINDER/ })).toHaveCount(2);
  await expect(page.getByRole("row", { name: /PARENT_FORM_REMINDER/ }).first()).toContainText("SENT");
});

test("config: a changed interval is saved, and the JSON tree editor validates and publishes", async ({ page }) => {
  await page.goto("/admin/config");
  await page.getByLabel("Reminder interval (minutes)").fill("120");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Saved. Applies to the next job.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Reminder interval (minutes)")).toHaveValue("120");
  // Stage 6 and link expiry are configurable from the same form.
  await expect(page.getByLabel("Daily study log check (IST)")).toHaveValue("17:00");
  await expect(page.getByLabel("Then tell the parent after (minutes)")).toHaveValue("120");
  await expect(page.getByLabel("Parent form link expires after (days)")).toHaveValue("7");

  // The simulator walks the tree like a student would.
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("button", { name: "10", exact: true }).click();
  await page.getByRole("button", { name: "no", exact: true }).click();
  const simulator = page.getByTestId("simulator");
  await expect(simulator.getByText("Do you want to start a business?", { exact: true })).toBeVisible();
  await expect(simulator.getByText("Which exam?", { exact: true })).toHaveCount(0);

  // The JSON tab edits the same tree. A forward reference is flagged as you type and cannot be published.
  await page.getByRole("button", { name: "JSON" }).click();
  const editor = page.locator("textarea.font-mono");
  const valid = await editor.inputValue();
  const broken = JSON.parse(valid);
  broken.questions[0].showIf = { all: [{ q: "exam_prep", op: "eq", value: "yes" }] };
  await editor.fill(JSON.stringify(broken));
  await expect(page.getByText('showIf refers to "exam_prep", which is not an earlier question.')).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish" })).toBeDisabled();
  await editor.fill("{ not json");
  await expect(page.getByText(/Not valid JSON/)).toBeVisible();

  // A valid edit publishes as version 2, with no deploy.
  const edited = JSON.parse(valid);
  edited.questions[0].text = "Which class are you in this year?";
  await editor.fill(JSON.stringify(edited));
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Published version: 2")).toBeVisible();
});

test("the visual tree editor adds a conditional question, and the simulator follows it", async ({ page }) => {
  await page.goto("/admin/config");
  // The tree is drawn as a flow: "yes" and "no" to exam prep are separate branches,
  // and the exam planner only appears at the end of the "yes" path.
  const diagram = page.getByTestId("tree-diagram");
  await expect(diagram.getByText("any answer").first()).toBeVisible();
  await expect(diagram.getByText("yes", { exact: true })).toBeVisible();
  await expect(diagram.getByText("no", { exact: true })).toBeVisible();
  await expect(diagram.getByText("Shows: Your exam study planner")).toHaveCount(1);
  await expect(diagram.getByText("Onboarding complete")).toHaveCount(2);
  await expect(page.getByTestId("question-2")).toContainText("only if exam_prep is yes");

  // Clicking a box in the diagram opens that question for editing.
  await diagram.getByRole("button", { name: /Which exam\?/ }).click();
  await expect(page.getByTestId("question-2").getByLabel("Question text")).toHaveValue("Which exam?");

  await page.getByRole("button", { name: "Add question at the end" }).click();
  const card = page.getByTestId("question-4");
  await card.getByLabel("Question id").fill("coaching");
  await card.getByLabel("Question text").fill("Do you attend coaching classes?");
  await card.getByLabel("New option").fill("sometimes");
  await card.getByLabel("New option").press("Enter");
  await card.getByRole("button", { name: "Add condition" }).click();
  await card.getByLabel("Depends on question").selectOption("exam_prep");
  await card.getByLabel("Answer").selectOption("yes");
  await expect(card).toContainText("exam_prep is yes");
  await expect(page.getByText("Valid. No problems found.")).toBeVisible();
  // The new question shows up in the diagram, on the "yes" path only.
  await expect(diagram.getByRole("button", { name: /Do you attend coaching classes\?/ })).toHaveCount(1);

  // Moving it above the question it depends on is flagged at once.
  for (let i = 4; i > 1; i--) await page.getByTestId(`question-${i}`).getByRole("button", { name: "↑" }).click();
  await expect(page.getByText('Question "coaching": showIf refers to "exam_prep", which is not an earlier question.')).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish" })).toBeDisabled();
  for (let i = 1; i < 4; i++) await page.getByTestId(`question-${i}`).getByRole("button", { name: "↓" }).click();
  await expect(page.getByText("Valid. No problems found.")).toBeVisible();

  // Simulate "yes": the new question appears, with the new option.
  const coaching = page.getByTestId("simulator").getByText("Do you attend coaching classes?", { exact: true });
  await page.getByRole("button", { name: "Simulate" }).click();
  await page.getByRole("button", { name: "10", exact: true }).click();
  await page.getByRole("button", { name: "yes", exact: true }).click();
  await page.getByRole("button", { name: "JEE", exact: true }).click();
  await page.getByRole("button", { name: "not sure", exact: true }).click();
  await expect(coaching).toBeVisible();
  await expect(page.getByRole("button", { name: "sometimes", exact: true })).toBeVisible();

  // Simulate "no": it never appears.
  await page.getByRole("button", { name: "Restart" }).click();
  await page.getByRole("button", { name: "10", exact: true }).click();
  await page.getByRole("button", { name: "no", exact: true }).click();
  await page.getByRole("button", { name: "not sure", exact: true }).click();
  await expect(page.getByText("Onboarding complete. Content shown:")).toBeVisible();
  await expect(coaching).toHaveCount(0);

  // Add a question straight from the diagram, on the "no" branch of exam prep.
  await diagram.getByRole("button", { name: "Add a question after exam_prep when the answer is no" }).click();
  const added = page.getByTestId("question-2");
  await expect(added.getByLabel("Question text")).toHaveValue("New question");
  await expect(added).toContainText("only if exam_prep is no");
  await added.getByLabel("Question text").fill("Would you like to explore one?");
  await expect(diagram.getByRole("button", { name: /Would you like to explore one\?/ })).toHaveCount(1);
  await expect(page.getByText("Valid. No problems found.")).toBeVisible();

  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Published version: 3")).toBeVisible();
  await expect(page.getByTestId("question-5")).toContainText("coaching");
});

test("the outbox lists every message, and a row opens the full message in a side panel", async ({ page }) => {
  await page.goto("/admin/outbox");
  await expect(page.getByRole("columnheader", { name: "Student" })).toBeVisible();
  await page.getByLabel("Status").selectOption("SENT");
  const row = page.getByRole("row", { name: /PARENT_FORM_LINK/ }).first();
  await expect(row).toContainText("Welcome: onboarding form link");

  await row.click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByRole("heading", { name: "Welcome: onboarding form link" })).toBeVisible();
  await expect(panel.getByText("Idempotency key")).toBeVisible();
  await expect(panel.getByText(/Accepted by the provider on/)).toBeVisible();
  await expect(panel.getByRole("link", { name: /^Open / })).toBeVisible();
  await page.keyboard.press("Escape");

  // Filters narrow the list. Each one is a plain match on a column.
  const count = page.getByTestId("outbox-count");
  const rows = page.locator("tbody tr");
  await page.getByLabel("Status").selectOption("FAILED");
  await expect(count).not.toContainText(/Showing (\d+) of \1$/);
  for (const text of await rows.allInnerTexts()) expect(text).toContain("FAILED");

  await page.getByLabel("Channel").selectOption("WHATSAPP");
  for (const text of await rows.allInnerTexts()) expect(text).toContain("WHATSAPP");

  await page.getByRole("button", { name: "Clear" }).click();
  await page.getByLabel("Search messages").fill("Silent Family");
  await expect(rows.first()).toContainText("Silent Family");
  for (const text of await rows.allInnerTexts()) expect(text).toContain("Silent Family");

  await page.getByLabel("Search messages").fill("no-such-thing-anywhere");
  await expect(count).toContainText("Showing 0 of");
  await expect(page.getByText("No messages yet.")).toBeVisible();
});

test("templates say what they are for, insert variables with a click, and refuse a misspelt one", async ({ page }) => {
  await page.goto("/admin/templates");
  const card = page.getByTestId("template-APP_LINK_REMINDER_STUDENT");
  await expect(card).toContainText("Reminder to the student: log in to the app");
  await expect(card).toContainText("Every reminder interval until the student logs in");

  const body = card.getByLabel("Message");
  await body.fill("Hello ");
  await card.getByRole("button", { name: "studentName" }).click();
  await expect(body).toHaveValue("Hello {{studentName}}");

  // A typo cannot be saved.
  await body.fill("Hello {{studentNmae}}");
  await expect(card.getByText("Unknown variable: {{studentNmae}}")).toBeVisible();
  await expect(card.getByRole("button", { name: "Save" })).toBeDisabled();

  await body.fill("Hi {{studentName}}, please log in: {{link}}");
  await card.getByRole("button", { name: "Save" }).click();
  await expect(card.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("template-APP_LINK_REMINDER_STUDENT").getByLabel("Message")).toHaveValue(
    "Hi {{studentName}}, please log in: {{link}}",
  );
});

test("the metrics page shows the health numbers, and duplicate sends are zero", async ({ page }) => {
  await page.goto("/admin/metrics");
  await expect(page.getByText("Zero-touch", { exact: true })).toBeVisible();
  await expect(page.getByText("Payment to form submitted")).toBeVisible();
  await expect(page.getByText("Escalated to a CRO call").first()).toBeVisible();
  const duplicates = page.locator("div.rounded-lg").filter({ hasText: "Duplicate sends" }).last();
  await expect(duplicates).toContainText("0");
  await expect(duplicates).toContainText("Must be zero, always");
});

test("the CRO page shows each CRO's students and calls to make, and the outbox lists what is scheduled next", async ({ page }) => {
  await page.goto("/admin/cros");
  await expect(page.getByRole("heading", { name: "Asha Verma" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Rahul Nair" })).toBeVisible();
  await expect(page.getByText(/\d+ onboarding · \d+ active/).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Meera Shah" })).toBeVisible();

  // Reminders that are not due yet sit in the same outbox table, as SCHEDULED rows.
  await page.goto("/admin/outbox");
  await page.getByLabel("Status").selectOption("SCHEDULED");
  const scheduled = page.locator("tbody tr");
  await expect(scheduled.first()).toContainText("SCHEDULED");
  await expect(scheduled.first()).toContainText("due ");
  for (const text of await scheduled.allInnerTexts()) expect(text).toContain("SCHEDULED");
  await scheduled.first().click();
  await expect(page.getByRole("dialog").getByText(/Planned for .* Not written yet\./)).toBeVisible();

  await page.goto("/admin");
  await expect(page.getByRole("columnheader", { name: "Alerts" })).toBeVisible();
});
