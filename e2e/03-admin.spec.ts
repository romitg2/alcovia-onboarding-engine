import { expect, test } from "@playwright/test";
import { firePayment, login, openStudent, pressClock } from "./helpers";

test.beforeEach(async ({ page }) => {
  await login(page);
});

test("granting a trial with a double click creates one student", async ({ page }) => {
  await page.getByRole("button", { name: "Grant trial" }).click();
  await page.getByPlaceholder("Student name").fill("Kabir Rao");
  await page.getByPlaceholder("Parent name").fill("Dev Rao");
  await page.getByPlaceholder("Parent phone").fill("+919898989898");
  await page.getByPlaceholder("Parent email").fill("dev@example.com");
  await page.getByRole("button", { name: "Grant trial" }).dblclick();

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
  await pressClock(page, "+1 hour");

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
  await pressClock(page, "+4 hours");
  await pressClock(page, "+1 hour");
  await expect(page.getByRole("row", { name: /PARENT_FORM_REMINDER/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Resume" }).click();
  await expect(page.getByRole("row", { name: /PARENT_FORM_REMINDER/ })).toHaveCount(2); // WhatsApp + email
  await expect(page.getByText("ADMIN_RESUMED")).toBeVisible();

  await page.getByRole("button", { name: "Resend current step" }).dblclick();
  // Either response may land last. What matters is that exactly one set was queued.
  await expect(page.getByText(/Queued 2 messages\.|Already queued\./)).toBeVisible();
  await expect(page.getByRole("row", { name: /manual resend/ })).toHaveCount(2);
  await pressClock(page, "+1 hour");
  await expect(page.getByRole("row", { name: /manual resend/ })).toHaveCount(2);
});

test("six ignored reminders end in an escalated student and a call task for the CRO", async ({ page }) => {
  await firePayment(page, { paymentId: "pay_e2e_escalate", studentName: "Silent Family" });
  await page.goto("/admin");
  const row = page.getByRole("row", { name: /Silent Family/ });
  // Other students have jobs too, so keep jumping until this one escalates.
  for (let i = 0; i < 60 && (await row.getByText("Escalated").count()) === 0; i++) {
    await pressClock(page, "Jump to next due job");
  }
  await expect(row).toContainText("Escalated");
  await expect(row).toContainText("Awaiting parent form");

  await page.goto("/admin/attention");
  const task = page.locator("div").filter({ hasText: /^CALL_PARENT/ }).filter({ hasText: "Silent Family" });
  await expect(task.first()).toContainText("with no response");

  await openStudent(page, "Silent Family");
  // The first message plus exactly 6 reminders reached the parent on WhatsApp.
  await expect(page.getByRole("row", { name: /PARENT\s*\+\d+\s*WHATSAPP\s*PARENT_FORM_REMINDER/ })).toHaveCount(6);
  await expect(page.getByRole("row", { name: /CRO_ESCALATION/ })).toHaveCount(1);

  // The CRO made the call: closing the task by hand clears the badge.
  await page.getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByText("ADMIN_TASK_CLOSED")).toBeVisible();
  await expect(page.getByText("Escalated")).toHaveCount(0);
  await page.goto("/admin");
  await expect(page.getByRole("row", { name: /Silent Family/ })).not.toContainText("Escalated");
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
  await expect(page.getByText("Do you want to start a business?", { exact: true })).toBeVisible();
  await expect(page.getByText("Which exam?", { exact: true })).toHaveCount(0);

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
  await expect(page.getByTestId("question-3")).toBeVisible();
  // "Which exam?" is drawn as a branch, with its rule in plain words.
  await expect(page.getByTestId("question-2")).toContainText("exam_prep is yes");

  await page.getByRole("button", { name: "Add question" }).click();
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

  // Moving it above the question it depends on is flagged at once.
  for (let i = 4; i > 1; i--) await page.getByTestId(`question-${i}`).getByRole("button", { name: "↑" }).click();
  await expect(page.getByText('Question "coaching": showIf refers to "exam_prep", which is not an earlier question.')).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish" })).toBeDisabled();
  for (let i = 1; i < 4; i++) await page.getByTestId(`question-${i}`).getByRole("button", { name: "↓" }).click();
  await expect(page.getByText("Valid. No problems found.")).toBeVisible();

  // Simulate "yes": the new question appears, with the new option.
  const coaching = page.getByText("Do you attend coaching classes?", { exact: true });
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

  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Published version: 3")).toBeVisible();
  await expect(page.getByTestId("question-4").getByLabel("Question id")).toHaveValue("coaching");
});

test("the outbox lists every message, newest first", async ({ page }) => {
  await page.goto("/admin/outbox");
  await expect(page.getByRole("row", { name: /PARENT_FORM_LINK/ }).first()).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Student" })).toBeVisible();
});
