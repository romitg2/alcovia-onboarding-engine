import { expect, type Page } from "@playwright/test";

export async function login(page: Page) {
  await page.goto("/admin/login");
  await page.getByLabel("Password").fill(process.env.ADMIN_PASSWORD ?? "");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByRole("heading", { name: "Pipeline" })).toBeVisible();
}

// Fill the Simulate page and fire a signed mock Razorpay webhook.
export async function firePayment(
  page: Page,
  details: { paymentId: string; studentName: string; parentPhone?: string; parentEmail?: string },
) {
  await page.goto("/admin/simulate");
  await page.getByLabel("Payment id").fill(details.paymentId);
  await page.getByLabel("Student name").fill(details.studentName);
  if (details.parentPhone) await page.getByLabel("Parent phone").fill(details.parentPhone);
  if (details.parentEmail) await page.getByLabel("Parent email").fill(details.parentEmail);
  await page.getByRole("button", { name: "Fire webhook" }).click();
  await expect(page.getByText(`Webhook ${details.paymentId}: HTTP 200`)).toBeVisible();
}

export async function openStudent(page: Page, studentName: string) {
  await page.goto("/admin");
  await page.getByRole("link", { name: studentName }).click();
  await expect(page.getByRole("heading", { name: studentName })).toBeVisible();
}

// The newest link of one kind ("f" = parent form, "app" = student app) from the
// message bodies on the student page. This is how a parent would get it.
export async function linkFromMessages(page: Page, kind: "f" | "app"): Promise<string> {
  const pattern = new RegExp(`/${kind}/[\\w-]+\\.[\\w-]+`);
  await expect(page.locator("body")).toContainText(pattern);
  const text = await page.locator("body").innerText();
  return text.match(pattern)![0];
}

// Wait for a clock move to finish on the server and for the clock bar to refresh.
async function clockMoved(page: Page, click: () => Promise<void>) {
  const moved = page.waitForResponse(
    (r) => r.request().method() === "POST" && /admin\.(setClock|jumpToNextDueJob)/.test(r.url()),
  );
  await click();
  await moved;
  await page.waitForResponse((r) => r.request().method() === "GET" && r.url().includes("admin.clock"));
}

export async function jumpToNextDueJob(page: Page) {
  await clockMoved(page, () => page.getByRole("button", { name: "Jump to next due job" }).click());
}

// Set the simulated clock to an exact time of day, e.g. setClock(page, 9, 59, 50, "PM").
export async function setClock(page: Page, hour: number, minute: number, second: number, period: "AM" | "PM") {
  await page.getByLabel("Hour").fill(String(hour));
  await page.getByLabel("Minute").fill(String(minute));
  await page.getByLabel("Second").fill(String(second));
  await page.getByLabel("AM or PM").selectOption(period);
  await clockMoved(page, () => page.getByRole("button", { name: "Set time" }).click());
}

// Move the clock forward by whole hours, through the same "Set time" control:
// read the time on the bar, add the hours, and set that.
export async function advanceHours(page: Page, hours: number) {
  const text = await page.getByTestId("clock-now").innerText(); // "15 Dec, 10:00:05 am"
  const [, h, m, s, period] = text.match(/(\d+):(\d+):(\d+)\s*(am|pm)/i)!;
  const hour24 = ((Number(h) % 12) + (period.toLowerCase() === "pm" ? 12 : 0) + hours) % 24;
  await setClock(page, hour24 % 12 || 12, Number(m), Number(s), hour24 >= 12 ? "PM" : "AM");
}
