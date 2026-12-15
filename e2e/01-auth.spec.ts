import { expect, test } from "@playwright/test";
import { login } from "./helpers";

test("admin pages send a logged-out visitor to the login form", async ({ page }) => {
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/admin\/login$/);
  await page.goto("/admin/outbox");
  await expect(page).toHaveURL(/\/admin\/login$/);
});

test("a wrong password is refused, the right one opens the pipeline", async ({ page }) => {
  await page.goto("/admin/login");
  await page.getByLabel("Password").fill("definitely-wrong");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByText("Wrong password")).toBeVisible();

  await login(page);
  await expect(page.getByText(/Simulated time \(IST\):/)).toContainText("15 Dec, 10:0");

  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/admin\/login$/);
});

test("an expired or tampered link shows an error page, not a form", async ({ page }) => {
  await page.goto("/f/not-a-real-token.abc");
  await expect(page.getByText("This link is not valid")).toBeVisible();
  await page.goto("/app/not-a-real-token.abc");
  await expect(page.getByText("This link is not valid")).toBeVisible();
});
