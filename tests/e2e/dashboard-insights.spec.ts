import { expect, test } from "@playwright/test";

/** "My day" has two layouts; the pick sticks (cookie) and Classic is the default. */
test("an employee switches My day to Insights and back", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email, phone or username").fill("anitha@example.com");
  await page.getByLabel("Password", { exact: true }).fill("Employee@123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));

  const layout = page.getByRole("radiogroup", { name: "Dashboard layout" });
  await expect(layout.getByRole("radio", { name: "Classic" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("heading", { name: "This month" })).toBeVisible();

  await layout.getByRole("radio", { name: "Insights" }).click();
  await expect(page.getByRole("heading", { name: "Last 7 days" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Hours by day" }).getByRole("listitem")).toHaveCount(7);
  await expect(page.getByText("On-time streak")).toBeVisible();
  await expect(page.getByRole("heading", { name: "When you arrive" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your month so far" })).toBeVisible();
  // The punch card stays the same in both layouts.
  await expect(page.getByRole("button", { name: /Punch (in|out)/ })).toBeVisible();

  // The choice survives a reload.
  await page.reload();
  await expect(layout.getByRole("radio", { name: "Insights" })).toHaveAttribute("aria-checked", "true");
  await layout.getByRole("radio", { name: "Classic" }).click();
  await expect(page.getByRole("heading", { name: "This month" })).toBeVisible();
});
