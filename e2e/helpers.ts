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

// Press a clock bar button, then wait for the server to finish and the clock bar to refresh.
export async function pressClock(page: Page, button: "+1 hour" | "+4 hours" | "Jump to next due job") {
  const moved = page.waitForResponse(
    (r) => r.request().method() === "POST" && /admin\.(fastForward|jumpToNextDueJob)/.test(r.url()),
  );
  await page.getByRole("button", { name: button }).click();
  await moved;
  await page.waitForResponse((r) => r.request().method() === "GET" && r.url().includes("admin.clock"));
}
