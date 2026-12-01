import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * Multiple branches, end to end: add a branch with its own office location, a branch-only
 * holiday (and the clash check), move someone there, punch against the right office, limit a
 * role to one branch, and filter reports by branch. Puts everything back at the end, because
 * the following test files share this database.
 */

const BASE = "http://localhost:3100";
const CHENNAI = { latitude: 13.0827, longitude: 80.2707 };
const nextYear = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric" }).format(new Date())) + 1;

async function session(browser: Browser, identifier: string, password: string, geolocation?: { latitude: number; longitude: number }) {
  const context = await browser.newContext({
    baseURL: BASE,
    timezoneId: "Asia/Kolkata",
    ...(geolocation && { geolocation: { ...geolocation, accuracy: 10 }, permissions: ["geolocation"] }),
  });
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email, phone or username").fill(identifier);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
  return { page, close: () => context.close() };
}

async function pick(page: Page, combobox: string, option: string) {
  await page.getByRole("combobox", { name: combobox }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

async function setLocationCheck(page: Page, on: boolean) {
  await page.goto("/settings?tab=punching");
  const toggle = page.getByRole("switch", { name: "Restrict punching to the office" });
  if ((await toggle.getAttribute("aria-checked")) !== String(on)) {
    await toggle.click();
    await page.getByRole("button", { name: /Save/ }).click();
    await expect(page.getByText("Punching rules saved")).toBeVisible();
  }
}

async function editEmployee(page: Page, name: string) {
  await page.goto(`/employees?q=${encodeURIComponent(name.split(" ")[0]!)}`);
  await page.getByRole("link", { name }).first().click();
  await page.waitForURL(/\/employees\/\d+/);
  await page.goto(`${page.url().split("?")[0]}?edit=1`);
  await expect(page.getByRole("dialog")).toBeVisible();
}

test.describe.configure({ mode: "serial" });

test("branches: own office, branch holidays, branch-limited roles and filters", async ({ browser }) => {
  test.setTimeout(480_000);
  const admin = await session(browser, "admin", "admin");
  const a = admin.page;

  // 1. Head office exists (from the migration / seed); add Chennai with its own location.
  await a.goto("/settings?tab=branches");
  await expect(a.getByTestId("branch-Head office")).toContainText("Main");
  await a.getByRole("button", { name: "Add branch" }).click();
  const sheet = a.getByRole("dialog");
  await sheet.getByLabel("Name").fill("Chennai");
  await sheet.getByLabel("Code (optional)").fill("chn");
  await sheet.getByLabel("Address").fill("Anna Salai, Chennai 600002");
  await sheet.getByLabel("Latitude").fill(String(CHENNAI.latitude));
  await sheet.getByLabel("Longitude").fill(String(CHENNAI.longitude));
  await sheet.getByRole("button", { name: "Add branch" }).click();
  await expect(a.getByTestId("branch-Chennai")).toContainText("Location set · 200 m");
  await expect(a.getByTestId("branch-Chennai")).toContainText("CHN");

  // 2. A Chennai-only holiday; an all-branch holiday on the same date is refused.
  await a.goto(`/holidays?year=${nextYear}`);
  await a.getByRole("button", { name: "Add holiday" }).first().click();
  const hs = a.getByRole("dialog");
  await hs.getByLabel("Date").fill(`${nextYear}-01-15`);
  await hs.getByLabel("Name").fill("Pongal (Chennai)");
  await hs.getByRole("radio", { name: "Some branches" }).click();
  await hs.getByRole("checkbox", { name: "Chennai" }).check();
  await hs.getByRole("checkbox", { name: "Head office" }).uncheck();
  await hs.getByRole("button", { name: "Add holiday" }).click();
  await expect(a.getByTestId("holiday").filter({ hasText: "Pongal (Chennai)" })).toContainText("Chennai");

  await a.getByRole("button", { name: "Add holiday" }).first().click();
  await hs.getByLabel("Date").fill(`${nextYear}-01-15`);
  await hs.getByLabel("Name").fill("Company day");
  await hs.getByRole("button", { name: "Add holiday" }).click();
  await expect(hs.getByText(/already Pongal \(Chennai\)/)).toBeVisible();
  await hs.getByRole("button", { name: "Cancel" }).click();

  // 3. Meena moves to Chennai.
  await editEmployee(a, "Meena Krishnan");
  await pick(a, "Branch", "Chennai");
  await a.getByRole("button", { name: /Save/ }).click();
  await expect(a.getByText("Changes saved")).toBeVisible();

  // Holidays follow the branch: Meena sees the Chennai holiday, Anitha (Head office) doesn't.
  const meena = await session(browser, "meena@example.com", "Employee@123", CHENNAI);
  await meena.page.goto(`/holidays?year=${nextYear}`);
  await expect(meena.page.getByText("Pongal (Chennai)").first()).toBeVisible();
  const anitha = await session(browser, "anitha@example.com", "Employee@123", CHENNAI);
  await anitha.page.goto(`/holidays?year=${nextYear}`);
  await expect(anitha.page.getByText("Pongal (Chennai)")).toHaveCount(0);

  // 4. Location check on: Meena punches at Chennai; Anitha at Chennai is told her own office.
  await setLocationCheck(a, true);
  await meena.page.goto("/dashboard");
  await meena.page.getByRole("button", { name: "Punch in" }).click();
  await expect(meena.page.getByText("Punched in", { exact: true }).first()).toBeVisible();
  await anitha.page.goto("/dashboard");
  await anitha.page.getByRole("button", { name: "Punch in" }).click();
  await expect(anitha.page.getByText(/from Head office\. Punch from within 200 m/)).toBeVisible();
  await setLocationCheck(a, false);

  // 5. A role limited to Chennai only reaches Chennai staff (and the holder themselves).
  await a.goto("/access?tab=roles");
  await a.getByRole("button", { name: "New role" }).click();
  const rs = a.getByRole("dialog");
  await rs.getByLabel("Name").fill("Chennai HR");
  await rs.getByText("Everyone", { exact: true }).click();
  await rs.getByRole("checkbox", { name: "View employees" }).check();
  await rs.getByRole("checkbox", { name: "Manage assets" }).check();
  await rs.getByRole("radio", { name: "Some branches" }).click();
  await rs.getByRole("checkbox", { name: "Chennai" }).check();
  await rs.getByRole("checkbox", { name: "Head office" }).uncheck();
  await rs.getByRole("button", { name: "Create role" }).click();
  await expect(a.getByText("Chennai only")).toBeVisible();

  await a.goto("/access?tab=users");
  await pick(a, "Role for Praveen Kumar", "Chennai HR");
  await expect(a.getByText("Praveen Kumar is now Chennai HR")).toBeVisible();

  const praveen = await session(browser, "praveen@example.com", "Employee@123");
  await praveen.page.goto("/employees");
  await expect(praveen.page.getByText("Meena Krishnan").first()).toBeVisible();
  // Two rows: Meena (Chennai) and Praveen himself. (Lakshmi's name shows only as Meena's manager.)
  const rows = praveen.page.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "Anitha Raman" })).toHaveCount(0);
  await expect(rows.filter({ hasText: "Praveen Kumar" })).toHaveCount(1);

  // Assets: a branch-limited manager can only hand equipment to people in their branch.
  await praveen.page.goto("/assets");
  await praveen.page.getByRole("button", { name: "Add asset" }).first().click();
  const as = praveen.page.getByRole("dialog");
  await as.getByLabel("Name").fill("Chennai laptop");
  await as.getByLabel("Category").fill("Laptop");
  await as.getByRole("button", { name: "Add asset" }).click();
  await praveen.page.getByRole("row", { name: /Chennai laptop/ }).getByRole("button").first().click();
  const detail = praveen.page.getByRole("dialog");
  await detail.getByRole("button", { name: "Hand over" }).first().click();
  await detail.getByRole("combobox").click();
  await expect(praveen.page.getByRole("option", { name: /Meena Krishnan/ })).toBeVisible();
  await expect(praveen.page.getByRole("option", { name: /Anitha Raman/ })).toHaveCount(0);
  await praveen.page.keyboard.press("Escape");
  // Remove the test laptop (never handed out, so it can be deleted).
  await praveen.page.goto("/assets");
  await praveen.page.getByRole("row", { name: /Chennai laptop/ }).getByRole("button").first().click();
  await praveen.page.getByRole("dialog").getByRole("button", { name: "Delete asset" }).click();
  await expect(praveen.page.getByRole("row", { name: /Chennai laptop/ })).toHaveCount(0);

  // 6. Reports filter by branch.
  await a.goto("/reports?report=monthly-summary");
  await pick(a, "Branch", "Chennai");
  await expect(a.getByRole("table")).toContainText("Meena Krishnan");
  await expect(a.getByRole("table")).not.toContainText("Anitha Raman");
  const href = await a.getByRole("link", { name: "Export Excel" }).getAttribute("href");
  expect(href).toContain("branch=");
  expect((await a.request.get(href!)).status()).toBe(200);

  // Put things back for the following test files.
  await a.goto("/access?tab=users");
  await pick(a, "Role for Praveen Kumar", "Employee");
  await expect(a.getByText("Praveen Kumar is now Employee")).toBeVisible();
  await editEmployee(a, "Meena Krishnan");
  await pick(a, "Branch", "Head office · main");
  await a.getByRole("button", { name: /Save/ }).click();
  await expect(a.getByText("Changes saved")).toBeVisible();

  // Remove what this test added, in an order the app allows: the branch-only holiday and the
  // limited role first (they'd stop the branch being deleted), then the branch.
  await a.goto(`/holidays?year=${nextYear}`);
  await a.getByRole("button", { name: "Delete Pongal (Chennai)" }).click();
  await a.getByRole("alertdialog").getByRole("button", { name: "Delete holiday" }).click();
  await expect(a.getByText("Pongal (Chennai) removed")).toBeVisible();
  await a.goto("/access?tab=roles");
  await a.getByRole("button", { name: "Actions for Chennai HR" }).click();
  await a.getByRole("menuitem", { name: "Delete role" }).click();
  await a.getByRole("alertdialog").getByRole("button", { name: "Delete role" }).click();
  await expect(a.getByText(/Role "Chennai HR" deleted/)).toBeVisible();
  await a.goto("/settings?tab=branches");
  await a.getByRole("button", { name: "Delete Chennai" }).click();
  await a.getByRole("alertdialog").getByRole("button", { name: "Delete branch" }).click();
  await expect(a.getByTestId("branch-Chennai")).toHaveCount(0);

  await Promise.all([admin.close(), meena.close(), anitha.close(), praveen.close()]);
});
