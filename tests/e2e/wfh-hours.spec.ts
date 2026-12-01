import { expect, test, type Page } from "@playwright/test";

/**
 * WFH working hours (Settings → Policies): on an approved WFH day, late arrival is measured
 * against the WFH start instead of the office shift; switched off, a WFH day has no late check.
 */

async function signIn(page: Page, identifier: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email, phone or username").fill(identifier);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

async function setWfhHours(page: Page, on: boolean) {
  await page.goto("/settings?tab=policies");
  const toggle = page.getByRole("switch", { name: "Set WFH working hours" });
  if ((await toggle.getAttribute("aria-checked")) !== String(on)) await toggle.click();
  if (on) {
    await page.getByLabel("Starts at").fill("06:00");
    await page.getByLabel("Ends at").fill("19:00");
  }
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText(on ? "WFH hours saved" : "WFH hours switched off")).toBeVisible();
}

const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);

/** Divya's day on the muster calendar: its accessible name says status, times and late minutes. */
const dayButton = (page: Page) => page.getByRole("region", { name: /^Day: / }).getByRole("button", { name: new RegExp(`^Divya Sundar, `) });

test.describe.configure({ mode: "serial" });

test("WFH hours: late counts against the WFH start; off again, the WFH day has no late check", async ({ browser }) => {
  test.setTimeout(300_000);
  const hrCtx = await browser.newContext({ baseURL: "http://localhost:3100", timezoneId: "Asia/Kolkata" });
  const hr = await hrCtx.newPage();
  await signIn(hr, "hr@example.com", "Hr@12345");

  // A recent weekday on which Divya punched in and out, with no request on it yet.
  let date = "";
  for (let back = 8; back <= 30 && !date; back++) {
    const d = ymd(new Date(Date.now() - back * 86_400_000));
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    await hr.goto(`/muster?month=${d.slice(0, 7)}&layout=calendar&day=${d}`);
    const label = (await dayButton(hr).getAttribute("aria-label").catch(() => null)) ?? "";
    if (/· (Present|Late) · \d\d:\d\d [AP]M – \d\d:\d\d [AP]M/.test(label)) date = d;
  }
  expect(date, "a recent punched weekday for Divya").not.toBe("");

  // HR (an admin) records an approved WFH day for her on that date.
  await hr.goto("/requests");
  await hr.getByRole("button", { name: "Record for employee" }).click();
  const sheet = hr.getByRole("dialog", { name: "Record for employee" });
  await sheet.getByRole("combobox", { name: "Employee" }).click();
  await hr.getByPlaceholder("Search people").fill("Divya");
  await hr.getByRole("option", { name: /Divya Sundar/ }).click();
  await expect(sheet.getByTestId("entry-figures")).toBeVisible();
  await sheet.getByRole("tab", { name: "WFH" }).click();
  await sheet.getByLabel("From", { exact: true }).fill(date);
  await sheet.getByLabel("To", { exact: true }).fill(date);
  await sheet.getByLabel("Reason").fill("WFH hours check");
  await sheet.getByRole("button", { name: "Record & approve" }).click();
  await expect(hr.getByText("Work from home recorded and approved for Divya Sundar")).toBeVisible();

  // Without WFH hours: a WFH day, no late check.
  await hr.goto(`/muster?month=${date.slice(0, 7)}&layout=calendar&day=${date}`);
  await expect(dayButton(hr)).toHaveAttribute("aria-label", /· WFH ·/);
  await expect(dayButton(hr)).not.toHaveAttribute("aria-label", /late by/);

  // With WFH hours from 06:00, her usual morning punch is late, and the day stays WFH.
  const adminCtx = await browser.newContext({ baseURL: "http://localhost:3100", timezoneId: "Asia/Kolkata" });
  const admin = await adminCtx.newPage();
  await signIn(admin, "admin", "admin");
  await setWfhHours(admin, true);
  await hr.reload();
  await expect(dayButton(hr)).toHaveAttribute("aria-label", /· WFH · .* late by \d/);

  // Off again: back to no late check.
  await setWfhHours(admin, false);
  await hr.reload();
  await expect(dayButton(hr)).not.toHaveAttribute("aria-label", /late by/);
  await Promise.all([hrCtx.close(), adminCtx.close()]);
});
