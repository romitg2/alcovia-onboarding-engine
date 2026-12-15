import { expect, test } from "@playwright/test";
import { firePayment, linkFromMessages, login, openStudent } from "./helpers";

// The happy path, end to end, through the same screens a reviewer would click.
test("payment to active: webhook, parent form, first login, questions, study log", async ({ page }) => {
  await login(page);

  await test.step("the same payment webhook twice creates one student", async () => {
    await firePayment(page, { paymentId: "pay_e2e_journey", studentName: "Meera Shah" });
    await expect(page.getByText('"duplicate":false')).toBeVisible();

    await page.getByRole("button", { name: "Send the same webhook again" }).click();
    await expect(page.getByText('Same webhook again: HTTP 200 {"ok":true,"duplicate":true}')).toBeVisible();

    await page.getByRole("button", { name: "Send with a bad signature" }).click();
    await expect(page.getByText("Bad signature: HTTP 401")).toBeVisible();

    await page.goto("/admin");
    await expect(page.getByRole("link", { name: "Meera Shah" })).toHaveCount(1);
    await expect(page.getByRole("row", { name: /Meera Shah/ })).toContainText("Awaiting parent form");
  });

  let formLink = "";
  await test.step("the first messages went out at once, with the form link", async () => {
    await openStudent(page, "Meera Shah");
    await expect(page.getByText("PAYMENT_SUCCEEDED")).toBeVisible();
    // One set only: parent WhatsApp + parent email + CRO email.
    await expect(page.getByRole("row", { name: /PARENT_FORM_LINK/ })).toHaveCount(2);
    await expect(page.getByRole("row", { name: /CRO_NEW_STUDENT/ })).toHaveCount(1);
    await expect(page.getByRole("row", { name: /PARENT_FORM_LINK/ }).first()).toContainText("SENT");
    await expect(page.getByText(/REMINDER #1 for Awaiting parent form/)).toBeVisible();
    formLink = await linkFromMessages(page, "f");
  });

  await test.step("the parent submits the form, and the link is then spent", async () => {
    await page.goto(formLink);
    await expect(page.getByText("set up Meera's account")).toBeVisible();
    await page.getByLabel("Class").fill("10");
    await page.getByLabel("School").fill("DPS RK Puram");
    await page.getByLabel("Student's phone (optional)").fill("+919900112233");
    await page.getByRole("button", { name: "Submit" }).click();
    await expect(page.getByText("Thank you!")).toBeVisible();

    await page.reload();
    await expect(page.getByText("already been submitted")).toBeVisible();
  });

  let appLink = "";
  await test.step("the form reminder is cancelled and the app link is queued at once", async () => {
    await openStudent(page, "Meera Shah");
    await expect(page.getByText("FORM_SUBMITTED")).toBeVisible();
    await expect(page.getByText("Awaiting first login").first()).toBeVisible();
    await expect(page.getByText(/REMINDER #1 for Awaiting parent form/)).toHaveCount(0);
    await expect(page.getByText(/REMINDER #1 for Awaiting first login/)).toBeVisible();
    await expect(page.getByRole("row", { name: /APP_LINK_STUDENT/ })).toContainText("+919900112233");
    appLink = await linkFromMessages(page, "app");
  });

  await test.step('the student logs in and answers; "no" to exam prep skips "Which exam?"', async () => {
    await page.goto(appLink);
    await expect(page.getByText("Hi Meera! Log in to get started.")).toBeVisible();
    await page.getByRole("button", { name: "Log in" }).click();

    await expect(page.getByText("Which class are you in?")).toBeVisible();
    await page.getByRole("button", { name: "10", exact: true }).click();
    await expect(page.getByText("Are you preparing for a competitive exam?")).toBeVisible();
    await page.getByRole("button", { name: "no", exact: true }).click();

    await expect(page.getByText("Do you want to start a business?")).toBeVisible();
    await expect(page.getByText("Which exam?")).toHaveCount(0);
    await page.getByRole("button", { name: "not sure" }).click();

    await expect(page.getByText("You are all set, Meera.")).toBeVisible();
    await expect(page.getByText("Your exam study planner")).toHaveCount(0);
  });

  await test.step("the student submits today's study log", async () => {
    await page.getByRole("button", { name: "Submit today's study log" }).click();
    await expect(page.getByText("Today's study log is submitted.")).toBeVisible();
    await page.reload();
    await expect(page.getByText("Today's study log is submitted.")).toBeVisible();
  });

  await test.step("the admin panel shows the student as active, with the full timeline", async () => {
    await page.goto("/admin");
    await expect(page.getByRole("row", { name: /Meera Shah/ })).toContainText("Active");
    await openStudent(page, "Meera Shah");
    for (const event of ["FIRST_LOGIN", "ONBOARDING_COMPLETED", "STUDY_LOG_SUBMITTED"]) {
      await expect(page.getByText(event)).toBeVisible();
    }
    await expect(page.getByText("exam_prep: no")).toBeVisible();
    // No onboarding reminder was ever needed.
    await expect(page.getByRole("row", { name: /_REMINDER/ })).toHaveCount(0);
  });
});
