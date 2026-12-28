import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { parseSettings } from "../../src/utils/config";
import { STORAGE_KEY } from "../src/settings-store";

const pieces = (page: Page, row: number) => page.getByRole("group", { name: `Row ${row}` }).getByRole("button");
const piece = (page: Page, name: string) => page.locator(".re .re-piece", { hasText: name }).first();
const footer = (page: Page) => page.locator(".ex > .fr .fr-row");

async function open(page: Page, path = "/docs/your-footer/"): Promise<void> {
  await page.goto(path);
  // The dev server reloads its first page once, when it is started for the first time.
  if (process.env.PLAYWRIGHT_MODE === "dev") await page.waitForLoadState("networkidle");
  await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
}
async function choose(page: Page, list: string | RegExp, name: string): Promise<void> {
  await page.locator(".yf-tools").getByRole("combobox", { name: list }).click();
  await page.getByRole("option", { name, exact: true }).click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
}
async function middle(page: Page, name: string): Promise<{ x: number; y: number }> {
  const box = (await piece(page, name).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function drag(page: Page, name: string, to: { x: number; y: number }, drop = true): Promise<void> {
  const from = await middle(page, name);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y + 3);
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await expect(page.locator(".re-piece.ghost")).toHaveText(name);
  if (!drop) await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".re-piece.ghost")).toHaveCount(0);
}
async function downloaded(page: Page): Promise<ReturnType<typeof parseSettings>> {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download settings" }).click()]);
  expect(file.suggestedFilename()).toBe("cxstatusline.json");
  return parseSettings(readFileSync(await file.path(), "utf8"));
}

test("widgets are dragged inside a row and into another one, and Escape puts them back", async ({ page }) => {
  await open(page);
  const start = await pieces(page, 1).allTextContents();
  expect(start[0]).toBe("Model");
  const target = await middle(page, start[2]!);
  await drag(page, "Model", { x: target.x + 20, y: target.y });
  await expect(pieces(page, 1)).toHaveText([start[1]!, start[2]!, "Model", ...start.slice(3)]);
  await expect(footer(page).first()).not.toHaveText(/^Model/);

  await drag(page, "Model", await middle(page, (await pieces(page, 3).first().textContent())!), false);
  await expect(pieces(page, 1).nth(2)).toHaveText("Model");
  const third = await middle(page, (await pieces(page, 3).first().textContent())!);
  await drag(page, "Model", { x: third.x - 15, y: third.y });
  await expect(pieces(page, 3).first()).toHaveText("Model");
  await expect(footer(page).nth(2)).toHaveText(/^Model: GPT/);
});

test("the keyboard moves a widget as in the editor, and says where it is", async ({ page }) => {
  await open(page);
  const start = await pieces(page, 1).allTextContents();
  await piece(page, "Model").click();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowRight");
  await expect(pieces(page, 1).nth(1)).toHaveText(/Model/);
  await expect(page.locator(".re [aria-live]")).toHaveText(`Model: row 1, place 2 of ${start.length}`);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(pieces(page, 2).nth(1)).toHaveText("Model");
  await expect(pieces(page, 2).nth(1)).toBeFocused();
  await page.keyboard.press("Delete");
  await expect(piece(page, "Model")).toHaveCount(0);
  await page.locator(".yf-tools").getByRole("button", { name: "Undo" }).click();
  await expect(pieces(page, 2).nth(1)).toHaveText("Model");
});

test("Escape gives up a move, and leaves nothing to undo", async ({ page }) => {
  await open(page);
  const start = await page.locator(".re").textContent();
  await piece(page, "Weekly Reset Timer").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(pieces(page, 2).nth(2)).toHaveText("◆ Weekly Reset Timer");
  await page.keyboard.press("Escape");
  await expect(pieces(page, 1).nth(1)).toHaveText("Weekly Reset Timer");
  await expect(pieces(page, 1).nth(1)).toBeFocused();
  expect((await page.locator(".re").textContent())!.replace(/Weekly Reset Timer: row.*$/, "")).toBe(start);
  await expect(page.locator(".yf-tools").getByRole("button", { name: "Undo" })).toBeDisabled();
});

test("a move ends when the reader goes on to something else, so Escape takes back nothing more", async ({ page }) => {
  await open(page);
  await piece(page, "Weekly Reset Timer").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await choose(page, /theme/, "Nord");
  await piece(page, "Weekly Reset Timer").focus();
  await page.keyboard.press("Escape");
  await expect(page.locator(".ex > .fr .fr-shape").first()).toBeVisible();
  await expect(pieces(page, 2).nth(1)).toHaveText("Weekly Reset Timer");
});

test("letting go far from the rows moves nothing", async ({ page }) => {
  await open(page);
  const start = await page.locator(".re-pieces").allTextContents();
  const from = await middle(page, "Model");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 60, { steps: 3 });
  await expect(page.locator(".re-mark")).toHaveCount(1);
  await page.mouse.move(40, 300, { steps: 3 });
  await expect(page.locator(".re-piece.ghost")).toHaveCount(1);
  await expect(page.locator(".re-mark")).toHaveCount(0);
  await page.mouse.up();
  expect(await page.locator(".re-pieces").allTextContents()).toEqual(start);
});

test("the arrows go along a row and between rows, Home and End to its ends", async ({ page }) => {
  await open(page);
  await piece(page, "Context Bar").focus();
  const on = page.locator(".re-piece:focus");
  for (const [key, name] of [["ArrowDown", "Weekly Usage"], ["ArrowDown", "Codex Session ID"], ["ArrowUp", "Weekly Usage"], ["Home", "Thinking Effort"], ["End", "Tokens Cached"], ["ArrowRight", "Memory Usage"]] as const) {
    await page.keyboard.press(key);
    await expect(on, key).toHaveText(name);
  }
});

test("a move also ends with a click on nothing", async ({ page }) => {
  await open(page);
  await piece(page, "Model").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".re-piece.moving")).toHaveCount(1);
  await page.locator("h1").click();
  await expect(page.locator(".re-piece.moving")).toHaveCount(0);
});

test("removing a widget leaves the focus on the next one", async ({ page }) => {
  await open(page);
  const start = await pieces(page, 1).allTextContents();
  await piece(page, start[1]!).click();
  await page.getByRole("button", { name: `Remove ${start[1]}` }).click();
  await expect(pieces(page, 1)).toHaveText([start[0]!, ...start.slice(2)]);
  await expect(pieces(page, 1).nth(1)).toBeFocused();
});

test("options, theme and new widgets end up in the file, and cxstatusline accepts it", async ({ page }) => {
  await open(page);
  await piece(page, "Git Branch").click();
  await page.getByRole("group", { name: "Keys of Git Branch" }).getByRole("button", { name: "Short" }).click();
  await choose(page, /theme/, "Nord Aurora");
  await choose(page, "Add a widget", "Git Root Dir");
  await expect(piece(page, "Git Root Dir")).toHaveAttribute("aria-pressed", "true");
  const { settings, error } = await downloaded(page);
  expect(error).toBeFalsy();
  expect(settings.powerline).toMatchObject({ enabled: true, theme: "nord-aurora" });
  expect(settings.lines.flat().find(({ type }) => type === "git-branch")!.metadata).toEqual({ fishStyle: "true" });
  expect(settings.lines[0]!.at(-1)!.type).toBe("git-root-dir");
});

test("the list of widgets is searched by typing, and works by keyboard alone", async ({ page }) => {
  await open(page);
  const before = await pieces(page, 1).count();
  await page.locator(".yf-tools").getByRole("combobox", { name: "Add a widget" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("option")).toHaveCount(34);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  // Letters on the closed list, and faster than it opens, search as well. They once added a widget each.
  await page.keyboard.type("branch");
  await expect(page.getByRole("combobox", { name: "Search: Add a widget" })).toHaveValue("branch");
  await expect(pieces(page, 1)).toHaveCount(before);
  await expect(page.getByRole("option")).toHaveText([/^Git Branch/]);
  await page.keyboard.type("zzz");
  await expect(page.getByText("Nothing found. Try “git” or “tokens”.")).toBeVisible();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Backspace");
  // The first match is chosen already, so Enter is enough once it is there.
  await expect(page.getByRole("option", { name: /^Git Branch/ })).toHaveAttribute("data-highlighted", "");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(pieces(page, 1)).toHaveCount(before + 1);
  await expect(pieces(page, 1).last()).toHaveText("Git Branch");
});

test("keys pressed before the search field has the focus are not lost", async ({ page }) => {
  await page.addInitScript(() => {
    const focus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (options) {
      if (this.getAttribute("aria-label")?.startsWith("Search:")) addEventListener("focus-now", () => focus.call(this, options), { once: true });
      else focus.call(this, options);
    };
  });
  await open(page);
  await page.locator(".yf-tools").getByRole("combobox", { name: "Add a widget" }).focus();
  await page.keyboard.type("branchzzz");
  for (let i = 0; i < 3; i++) await page.keyboard.press("Backspace");
  const search = page.getByRole("combobox", { name: "Search: Add a widget" });
  await expect(search).not.toBeFocused();
  await page.evaluate(() => dispatchEvent(new Event("focus-now")));
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("branch");
  await expect(page.getByRole("option")).toHaveText([/^Git Branch/]);
});

test("a time zone is chosen from a list, whose letters are not taken for keys of the widget", async ({ page }) => {
  await open(page);
  await piece(page, "Weekly Reset Timer").click();
  const keys = page.getByRole("group", { name: "Keys of Weekly Reset Timer" });
  await keys.getByRole("button", { name: "Date and time" }).click();
  await keys.getByRole("button", { name: "Time zone" }).click();
  await page.keyboard.type("Toky");
  await page.getByRole("option", { name: /Tokyo/ }).click();
  await expect(footer(page).first()).toContainText("Weekly Reset: ");
  const { settings } = await downloaded(page);
  expect(settings.lines.flat().find(({ type }) => type === "weekly-reset-timer")!.metadata).toMatchObject({ absolute: "true", timezone: "Asia/Tokyo" });
});

test("an emptied footer says so, cannot be taken away, and the default comes back", async ({ page }) => {
  await open(page);
  await piece(page, "Model").click();
  while (await page.locator(".re .re-piece").count()) await page.keyboard.press("Delete");
  await expect(page.locator(".ex > .fr")).toHaveText("Your footer is empty. Add a widget below.");
  await expect(page.getByRole("combobox", { name: "Add a widget" })).toBeFocused();
  await expect(page.locator(".yf-take")).toContainText("Add a widget first.");
  await expect(page.getByRole("button", { name: "Download settings" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Copy settings" })).toBeDisabled();
  await choose(page, "Add a widget", "Version");
  await expect(pieces(page, 1)).toHaveText(["Version"]);
  await page.getByRole("button", { name: "Reset to default" }).click();
  await expect(pieces(page, 1).first()).toHaveText("Model");
  await expect(page.getByRole("button", { name: "Reset to default" })).toBeDisabled();
});

test("copy gives the same settings as the file, and says when it cannot", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const copy = page.locator(".yf-take .btn").nth(1);
  await copy.click();
  await expect(copy).toHaveText("Copied");
  const [file] = await Promise.all([downloaded(page), expect(page.locator(".yf-take .btn").first()).toHaveText("Downloaded cxstatusline.json")]);
  expect(parseSettings(await page.evaluate(() => navigator.clipboard.readText()))).toEqual(file);
  await expect(copy).toHaveText("Copy settings");
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("no")); });
  await page.getByRole("button", { name: "Copy settings" }).click();
  await expect(page.locator(".yf-take [role=status]")).toContainText("please download");
});

test("letters keep their size, and a row without room ends in an ellipsis, as in a terminal", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await open(page);
  const strip = page.locator(".ex > .fr");
  const size = () => footer(page).first().evaluate((row) => getComputedStyle(row).fontSize);
  const before = await size();
  await expect(footer(page).first()).toHaveText(/^Model: .*…\s*$/);
  await expect(footer(page).nth(2)).not.toContainText("…");
  await expect(page.locator(".fr-about")).toContainText(/\d+ columns fit here/);

  await choose(page, "Add a widget", "Git Root Dir");
  await page.locator(".re").evaluate((rows) => rows.scrollIntoView({ block: "center" }));
  await drag(page, "Context Bar", await middle(page, (await pieces(page, 3).first().textContent())!));
  await choose(page, /theme/, "Nord");
  await expect(strip.locator(".fr-shape").first()).toBeVisible();
  expect(await size()).toBe(before);
  expect(await strip.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);

  await choose(page, /theme/, "None");
  await page.setViewportSize({ width: 1900, height: 800 });
  await piece(page, "Context Bar").click();
  await page.keyboard.press("Delete");
  await expect(strip).not.toContainText("…");
  await expect(page.locator(".fr-about")).toHaveCount(0);
  expect(await size()).toBe(before);
});

test("a flex separator pushes to the right edge, and the width widget knows the room", async ({ page }) => {
  await page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [STORAGE_KEY, JSON.stringify({
    version: 3, lines: [[{ id: "1", type: "model" }, { id: "2", type: "flex-separator" }, { id: "3", type: "version" }], [{ id: "4", type: "terminal-width" }]],
  })]);
  await page.setViewportSize({ width: 1100, height: 800 });
  await open(page);
  const edges = await footer(page).first().evaluate((row) => [row.getBoundingClientRect().right, row.lastElementChild!.getBoundingClientRect().right]);
  const letter = await page.locator(".fr-ruler").first().evaluate((ruler) => ruler.getBoundingClientRect().width / 50);
  // The width widget makes cxstatusline lay the row out itself, six columns early.
  expect(edges[0]! - edges[1]!).toBeGreaterThanOrEqual(0);
  expect(edges[0]! - edges[1]!).toBeLessThan(8 * letter);
  await expect(footer(page).nth(1)).toHaveText(/^Term: (9\d|1[01]\d)$/);
});

test("this page has no second footer at the bottom, and other pages have no copy button", async ({ page }) => {
  await open(page);
  await expect(page.locator(".yf-bar")).toHaveCount(0);
  await page.goto("/docs/widgets/git/");
  await expect(page.locator(".yf-bar")).toHaveCount(1);
  await expect(page.getByRole("button", { name: /Copy settings|Download settings/ })).toHaveCount(0);
});

for (const width of [320, 390]) {
  test(`the rows fit a phone of ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test.describe("with a finger", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  /** A touch as the browser gets it, so that it decides itself whether the page scrolls. */
  async function swipe(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, holdMs: number): Promise<void> {
    const client = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: { x: number; y: number }) => client.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [at] : [] });
    await touch("touchStart", from);
    await page.waitForTimeout(holdMs);
    for (let step = 1; step <= 10; step++) {
      await touch("touchMove", { x: from.x + ((to.x - from.x) * step) / 10, y: from.y + ((to.y - from.y) * step) / 10 });
      await page.waitForTimeout(16);
    }
    await touch("touchEnd");
  }

  test("a swipe over the widgets scrolls the page and moves nothing", async ({ page }) => {
    await open(page);
    await page.locator(".re").evaluate((rows) => rows.scrollIntoView({ block: "center" }));
    const start = await pieces(page, 1).allTextContents();
    const at = await middle(page, "Context Bar");
    const before = await page.evaluate(() => scrollY);
    await swipe(page, at, { x: at.x, y: at.y - 200 }, 0);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(before + 100);
    expect(await pieces(page, 1).allTextContents()).toEqual(start);
  });

  test("a widget that is held is lifted, and dragged without scrolling", async ({ page }) => {
    await open(page);
    await page.locator(".re").evaluate((rows) => rows.scrollIntoView({ block: "center" }));
    const before = await page.evaluate(() => scrollY);
    const third = await middle(page, (await pieces(page, 3).first().textContent())!);
    await swipe(page, await middle(page, "Model"), { x: third.x - 30, y: third.y }, 400);
    await expect(pieces(page, 3).first()).toHaveText("Model");
    expect(await page.evaluate(() => scrollY)).toBe(before);
  });
});
