// Sidebar helpers for the seven-destination shell (Home, Patients, Blood bank,
// Stock, Money and staff, Reports, Settings). A destination with several screens
// shows them under it while it is open; Home, Stock and Reports are one screen each.
export const GROUPS = [
  "Home",
  "Patients",
  "Blood bank",
  "Stock",
  "Money and staff",
  "Reports",
  "Settings",
];
/** Destinations that are a single screen and open it directly. */
export const SINGLE = ["Home", "Stock", "Reports"];
/** Every screen and the destination it sits under. */
export const SCREENS = {
  Home: "Home",
  "Patient list": "Patients",
  "Register child": "Patients",
  "Today's list": "Patients",
  "Alerts and reminders": "Patients",
  "Call sheet": "Patients",
  "Blood demand": "Blood bank",
  "Blood donors": "Blood bank",
  "Area map": "Blood bank",
  Stock: "Stock",
  Reports: "Reports",
  "Cash book": "Money and staff",
  Attendance: "Money and staff",
  Salaries: "Money and staff",
  Donors: "Money and staff",
  Staff: "Money and staff",
  "Payment setup": "Money and staff",
  "Users and permissions": "Settings",
  "Backups and licence": "Settings",
  "Audit log": "Settings",
  "Deleted records": "Settings",
  "Clinic settings": "Settings",
  "Lab tests": "Settings",
  "Data import and export": "Settings",
};
/** Screens kept off the sidebar since 0.1.10 (Home covers the day); they open from Ctrl+K. */
export const UNLISTED = ["Today's list"];
/** Home's title is the clinic day, such as "Monday, 28 Dec 2026". */
export const HOME_TITLE =
  /^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]{2} \d{4}$/;
/** Waits for Home, the landing screen since 0.1.10. */
export const waitHome = (page) =>
  page.getByRole("heading", { level: 1, name: HOME_TITLE }).waitFor();
export const isNav = (name) => name in SCREENS || GROUPS.includes(name);

export const sidebar = (page) =>
  page.getByRole("navigation", { name: "Main navigation" });
const narrow = (page) => (page.viewportSize()?.width ?? 1280) < 768;

/** On a narrow screen the sidebar is a sheet; open it when it is closed. */
export async function openNav(page) {
  if (!narrow(page)) return;
  const open = page.locator('[data-mobile="true"][data-state="open"]');
  if (await open.count()) return;
  // A sheet that is still closing is gone before the menu button is pressed.
  await sidebar(page).waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await open.waitFor();
}

/** Opens a destination or one of its screens, as a clerk would. */
export async function navTo(page, name) {
  if (UNLISTED.includes(name)) {
    if (narrow(page) && (await sidebar(page).isVisible()))
      await page.keyboard.press("Escape");
    await page.keyboard.press("Control+k");
    const box = page.getByRole("combobox", {
      name: /^(Search patients|Go to a screen)$/,
    });
    await box.fill(name);
    // The option reads the screen's name, then the destination it sits under.
    await page
      .getByRole("option")
      .filter({ has: page.getByText(name, { exact: true }) })
      .first()
      .click();
    return;
  }
  await openNav(page);
  const nav = sidebar(page);
  const target = nav.getByRole("button", { name, exact: true });
  if (GROUPS.includes(name)) return target.click();
  if (!(await target.count())) {
    await nav.getByRole("button", { name: SCREENS[name], exact: true }).click();
    await openNav(page);
  }
  await target.click();
}

/**
 * Whether this account can open a screen from the sidebar. Opens the screen's
 * destination to look, so it navigates.
 */
export async function canOpen(page, name) {
  await openNav(page);
  const nav = sidebar(page);
  const group = SCREENS[name] ?? name;
  const top = nav.getByRole("button", { name: group, exact: true });
  if (!(await top.count())) return false;
  if (group === name) return true;
  if (!(await nav.getByRole("button", { name, exact: true }).count())) {
    await top.click();
    await openNav(page);
    await nav.locator("[data-nav-screen], [aria-current]").first().waitFor();
  }
  const found = await nav.getByRole("button", { name, exact: true }).count();
  if (narrow(page)) await page.keyboard.press("Escape");
  return found > 0;
}

/** Every screen this account can open, destination by destination. */
export async function listScreens(page) {
  await openNav(page);
  const groups = await sidebar(page)
    .locator("[data-nav-group]")
    .evaluateAll((xs) => xs.map((x) => x.getAttribute("data-nav-group")));
  const screens = [];
  for (const g of groups) {
    await openNav(page);
    const nav = sidebar(page);
    await nav.getByRole("button", { name: g, exact: true }).click();
    if (SINGLE.includes(g)) {
      screens.push(g);
      continue;
    }
    await openNav(page);
    const sub = nav.locator(
      "li:has(> [data-nav-group='" + g + "']) [data-nav-screen]",
    );
    await sub.first().waitFor();
    screens.push(...(await sub.allInnerTexts()).map((t) => t.trim()));
  }
  if (narrow(page) && (await sidebar(page).isVisible()))
    await page.keyboard.press("Escape");
  return { groups, screens };
}

/** Picks an item in the account menu at the foot of the sidebar. */
export async function userMenu(page, item) {
  await openNav(page);
  await page.getByRole("button", { name: /^Account menu/ }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

/** Opens Ctrl+K, types a query and waits for the first matching child. */
export async function searchPatient(page, query) {
  await page.keyboard.press("Control+k");
  const box = page.getByRole("combobox", { name: "Search patients" });
  await box.waitFor();
  await box.fill(query);
  const hit = page
    .getByRole("option")
    .filter({ hasText: new RegExp(query, "i") })
    .first();
  await hit.waitFor();
  return hit;
}

/** Opens a child's profile through Ctrl+K search. */
export async function openPatient(page, name) {
  const hit = await searchPatient(page, name);
  await hit.click();
  await page.getByRole("heading", { name: new RegExp(name) }).waitFor();
}

/** Any open modal: a native dialog still on a 0.1.6 screen, a sheet, a viewer or a confirm. */
export const DIALOG = ":is(dialog[open], [role=dialog], [role=alertdialog])";

/** Answers a ConfirmDialog by its button, e.g. "Discard", "Leave" or "Stay". */
export async function answerConfirm(page, button, title) {
  const d = title
    ? page.getByRole("alertdialog", { name: title })
    : page.getByRole("alertdialog");
  await d.waitFor();
  await d.getByRole("button", { name: button, exact: true }).click();
  await d.waitFor({ state: "hidden" });
}
