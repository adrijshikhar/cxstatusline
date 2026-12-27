import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { parseSettings } from "../../src/utils/config";

const pieces = (page: Page, row: number) => page.getByRole("group", { name: `Row ${row}` }).getByRole("button");
const piece = (page: Page, name: string) => page.locator(".re .re-piece", { hasText: name }).first();
const footer = (page: Page) => page.locator(".ex > .fr .fr-row");

async function open(page: Page, path = "/docs/your-footer/"): Promise<void> {
  await page.goto(path);
  // The dev server reloads its first page once, when it is started for the first time.
  if (process.env.PLAYWRIGHT_MODE === "dev") await page.waitForLoadState("networkidle");
  await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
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
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(pieces(page, 2).nth(1)).toHaveText("Model");
});

test("options, theme and new widgets end up in the file, and cxstatusline accepts it", async ({ page }) => {
  await open(page);
  await piece(page, "Git Branch").click();
  await page.getByRole("group", { name: "Keys of Git Branch" }).getByRole("button", { name: "Short" }).click();
  await page.getByLabel("Theme").selectOption("nord-aurora");
  await page.getByLabel("Add a widget").selectOption("git-root-dir");
  await expect(piece(page, "Git Root Dir")).toHaveAttribute("aria-pressed", "true");
  const { settings, error } = await downloaded(page);
  expect(error).toBeFalsy();
  expect(settings.powerline).toMatchObject({ enabled: true, theme: "nord-aurora" });
  expect(settings.lines.flat().find(({ type }) => type === "git-branch")!.metadata).toEqual({ fishStyle: "true" });
  expect(settings.lines[0]!.at(-1)!.type).toBe("git-root-dir");
});

test("an emptied footer says so, and its file is still valid", async ({ page }) => {
  await open(page);
  await piece(page, "Model").click();
  while (await page.locator(".re .re-piece").count()) await page.keyboard.press("Delete");
  await expect(page.locator(".ex > .fr")).toHaveText("Your footer is empty. Add a widget below.");
  const { settings, error } = await downloaded(page);
  expect(error).toBeFalsy();
  expect(settings.lines).toEqual([[]]);
  await page.getByLabel("Add a widget").selectOption("version");
  await expect(pieces(page, 1)).toHaveText(["Version"]);
});

test("copy gives the same settings as the file, and says when it cannot", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  await page.getByRole("button", { name: "Copy settings" }).click();
  await expect(page.locator(".yf-take [role=status]")).toHaveText("Copied");
  expect(parseSettings(await page.evaluate(() => navigator.clipboard.readText()))).toEqual(await downloaded(page));
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("no")); });
  await page.getByRole("button", { name: "Copy settings" }).click();
  await expect(page.locator(".yf-take [role=status]")).toContainText("please download the file");
});

test("a laptop shows whole rows of the default layout, on this page and in the bar", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const path of ["/docs/your-footer/", "/docs/widgets/git/"]) {
    await page.goto(path);
    const strip = page.locator(path.includes("your-footer") ? ".ex > .fr" : ".yf-bar .fr");
    expect(await strip.evaluate((element) => element.scrollWidth - element.clientWidth), path).toBeLessThanOrEqual(0);
  }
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
