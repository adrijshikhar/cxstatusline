import { expect, test, type Page } from "@playwright/test";
import { SettingsSchema } from "../../src/types/Settings";
import { STORAGE_KEY } from "../src/settings-store";

const git = "/docs/widgets/git/";
const example = (page: Page, name: string) => page.locator(".ex", { has: page.getByRole("group", { name: `Keys of ${name}`, exact: true }) });
const bar = (page: Page) => page.getByRole("complementary", { name: "Your footer" });
const saved = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), STORAGE_KEY);

/** The examples answer only once their script has run. */
async function open(page: Page, path = git): Promise<void> {
  await page.goto(path);
  // The dev server reloads its first page once, when it is started for the first time.
  if (process.env.PLAYWRIGHT_MODE === "dev") await page.waitForLoadState("networkidle");
  for (const box of await page.locator(".ex").all()) await box.scrollIntoViewIfNeeded();
  await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
  await page.evaluate(() => scrollTo(0, 0));
}

test("the keys work as in the editor, by keyboard and by mouse, and the footer follows", async ({ page }) => {
  await open(page);
  const branch = example(page, "Git Branch");
  await expect(branch.locator(".fr")).toHaveText("⎇ feat/live-docs");
  await branch.locator(".kr-name").click();
  await page.keyboard.press("f");
  await expect(branch.locator(".fr")).toHaveText("⎇ f/live-docs");
  await expect(branch.locator(".kr-name")).toContainText("(fish-style)");
  await expect(bar(page)).toContainText("⎇ f/live-docs");
  await branch.getByRole("button", { name: "Without symbol or label" }).click();
  await expect(branch.locator(".fr")).toHaveText("f/live-docs");
  await expect(branch.locator(".kr-key.down")).toHaveCount(0);

  await branch.getByRole("button", { name: "Longest width" }).click();
  await page.keyboard.type("6");
  await expect(branch.locator(".fr")).toHaveText("f/l...");
  await page.keyboard.press("Enter");
  await page.keyboard.press("f");
  await expect(branch.locator(".fr")).toHaveText("fea...");
  expect(SettingsSchema.safeParse(await saved(page)).success).toBe(true);
});

test("Escape gives up what was typed, Enter keeps it, and the usual label comes back", async ({ page }) => {
  await open(page, "/docs/widgets/model/");
  const model = example(page, "Model");
  await model.getByRole("button", { name: /Label$/ }).first().click();
  await expect(model.getByLabel("Label", { exact: true })).toHaveValue("Model: ");
  await model.getByLabel("Label", { exact: true }).fill("AI: ");
  await expect(model.locator(".fr")).toHaveText("AI: GPT-5.6 Terra");
  await page.keyboard.press("Escape");
  await expect(model.locator(".fr")).toHaveText("Model: GPT-5.6 Terra");
  await page.keyboard.press("e");
  await model.getByLabel("Label", { exact: true }).fill("");
  await expect(model.locator(".fr")).toHaveText("GPT-5.6 Terra");
  await model.getByRole("button", { name: "Reset" }).focus();
  await page.keyboard.press("Enter");
  await expect(model.locator(".fr")).toHaveText("Model: GPT-5.6 Terra");
});

test("examples that were wrong once: terminal width, home folder, session ID of the default layout", async ({ page }) => {
  await open(page, "/docs/widgets/environment/");
  await expect(example(page, "Terminal Width").locator(".fr")).toHaveText(/^Term: \d+$/);
  const folder = example(page, "Current Working Dir");
  await folder.getByRole("button", { name: "Home as ~" }).click();
  await expect(folder.locator(".fr")).toHaveText("cwd: ~/code/shop");
  await open(page, "/docs/widgets/session/");
  await expect(example(page, "Codex Session ID").locator(".ex-foot")).toContainText("In your footer");
});

test("a held key stays down until it is let go", async ({ page }) => {
  await open(page);
  const branch = example(page, "Git Branch");
  await branch.locator(".kr-name").click();
  await page.keyboard.down("f");
  await expect(branch.locator(".kr-key.down")).toHaveText(/^f/);
  await page.waitForTimeout(300);
  await expect(branch.locator(".kr-key.down")).toHaveCount(1);
  await page.keyboard.up("f");
  await expect(branch.locator(".kr-key.down")).toHaveCount(0);
});

test("hiding shows what happens outside a repository", async ({ page }) => {
  await open(page);
  const branch = example(page, "Git Branch");
  await branch.getByRole("button", { name: "Show it outside a repository" }).click();
  await expect(branch.locator(".fr")).toContainText("no git");
  await branch.getByRole("button", { name: "Hide outside a repository" }).click();
  await expect(branch.locator(".fr")).toHaveText("Hidden: this widget shows nothing here.");
});

test("a widget goes into the chosen row, moves, and leaves; undo takes it back", async ({ page }) => {
  await open(page);
  const root = example(page, "Git Root Dir");
  await root.getByRole("button", { name: "Row 2" }).click();
  await expect(bar(page).locator(".fr-row").nth(1)).toContainText("shop");
  await root.getByRole("button", { name: "Row 3" }).click();
  await expect(bar(page).locator(".fr-row").nth(1)).not.toContainText("shop");
  await expect(bar(page).locator(".fr-row").nth(2)).toContainText("shop");
  await root.getByRole("button", { name: "Remove" }).click();
  await expect(bar(page).locator(".fr-row").nth(2)).not.toContainText("shop");
  await bar(page).getByRole("button", { name: "Undo" }).click();
  await expect(bar(page).locator(".fr-row").nth(2)).toContainText("shop");
  await page.reload();
  await expect(bar(page).locator(".fr-row").nth(2)).toContainText("shop");
});

test("the landing page's editor starts from the footer of the docs", async ({ page }) => {
  await open(page);
  await example(page, "Git Root Dir").getByRole("button", { name: "Row 2" }).click();
  const types = (await saved(page)).lines[1].map((item: { type: string }) => item.type);
  expect(types).toContain("git-root-dir");
  await page.goto("/");
  await expect(page.locator("#playground-skeleton")).toBeHidden();
  await page.locator("#edit").click();
  await expect(page.locator("#terminal")).toContainText("Main Menu", { timeout: 15_000 });
  // The editor's own sample value of Git Root Dir, in the second row.
  await expect(page.locator("#terminal .xterm-rows > div").filter({ hasText: /Thinking: high.*my-repo/ })).toHaveCount(1);
});

test("reading alone changes nothing that was saved", async ({ page }) => {
  await open(page);
  expect(await saved(page)).toBeNull();
});

test("the keys sound, and stay muted once the reader mutes them", async ({ page }) => {
  let loaded = 0;
  page.on("request", (request) => { if (request.url().includes("key-sounds")) loaded++; });
  await page.addInitScript(() => {
    const played = Object.assign(window, { played: 0 });
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) { played.played++; start.apply(this, args); };
  });
  const played = () => page.evaluate(() => (window as unknown as { played: number }).played);
  await open(page);
  expect(loaded).toBe(0);
  const short = example(page, "Git Branch").getByRole("button", { name: "Short" });
  await short.click();
  await expect.poll(played).toBe(2);
  const toggle = page.getByRole("banner").getByRole("switch", { name: "Sound of the keys" });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await short.click();
  await page.waitForTimeout(400);
  expect(await played()).toBe(2);

  loaded = 0;
  await page.reload();
  await expect(toggle).not.toBeChecked();
  await example(page, "Git Branch").getByRole("button", { name: "Short" }).click();
  await page.waitForTimeout(400);
  expect(loaded).toBe(0);
});

test("a phone has the mute button in the menu, and only the header and the bar stay in sight", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page);
  await page.evaluate(() => scrollTo(0, 600));
  await expect(page.locator("mobile-starlight-toc nav")).not.toBeInViewport();
  await expect(bar(page)).toBeInViewport();
  await page.getByRole("button", { name: "Menu" }).click();
  const toggle = page.locator(".side-end").getByRole("switch", { name: "Sound of the keys" });
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
});

test("without JavaScript the examples still show the footer", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(git);
  await expect(page.locator(".ex .fr").first()).toHaveText("⎇ feat/live-docs");
  await context.close();
});

for (const width of [320, 390, 768, 1280]) {
  test(`the page fits a screen of ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const box = (await bar(page).boundingBox())!;
    expect(box.x).toBe(0);
    // As wide as the page: next to it there may be a scrollbar.
    expect(box.width).toBe(await page.evaluate(() => document.documentElement.clientWidth));
    expect(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest(".yf-bar")), { x: 5, y: box.y + box.height / 2 })).toBe(true);
  });
}

test("no page keeps an empty strip for a scrollbar", async ({ page }) => {
  // So tall that nothing has to scroll.
  await page.setViewportSize({ width: 1440, height: 6000 });
  for (const path of ["/docs/install/", "/docs/widgets/git/"]) {
    await page.goto(path);
    const [header, all] = await page.evaluate(() => [document.querySelector("header")!.getBoundingClientRect().right, document.documentElement.clientWidth]);
    expect(header).toBe(all!);
  }
});

test("the keyboard never ends up behind the bar", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await page.locator(".ex button").first().focus();
  for (let i = 0; i < 45; i++) {
    const hidden = await page.evaluate(() => {
      const element = document.activeElement!, box = element.getBoundingClientRect();
      return element !== document.body && !element.closest(".yf-bar") && box.bottom > document.querySelector(".yf-bar")!.getBoundingClientRect().top + 1 ? element.textContent : "";
    });
    expect(hidden).toBe("");
    await page.keyboard.press("Tab");
  }
});

test("what stands at the right edge of a row is not covered by the links", async ({ page }) => {
  await page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [STORAGE_KEY, JSON.stringify({
    version: 3, lines: [[{ id: "1", type: "model" }, { id: "2", type: "flex-separator" }, { id: "3", type: "version" }]],
  })]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await expect(bar(page).locator(".fr-row").first()).toContainText("v0.180.0");
  const [end, links] = await bar(page).evaluate((element) => [element.querySelector(".fr-row")!.lastElementChild!.getBoundingClientRect().right, element.querySelector(".yf-actions")!.getBoundingClientRect().left]);
  expect(end!).toBeLessThanOrEqual(links!);
  expect(links! - end!).toBeLessThan(60);
});

test("a phone can undo as well", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page);
  const branch = example(page, "Git Branch");
  await branch.getByRole("button", { name: "Short" }).click();
  await bar(page).getByRole("button", { name: "Undo" }).click();
  await expect(branch.locator(".fr")).toHaveText("⎇ feat/live-docs");
});

test("going to a page without a right column moves neither the search field nor the title", async ({ page }) => {
  for (const width of [1160, 1512, 1728, 2100]) {
    await page.setViewportSize({ width, height: 900 });
    const starts: number[][] = [];
    for (const path of ["/docs/", "/docs/your-footer/"]) {
      await page.goto(path);
      starts.push(await page.evaluate(() => ["button[data-open-modal]", "h1"].map((part) => Math.round(document.querySelector(part)!.getBoundingClientRect().left))));
    }
    expect(starts[1], `${width}`).toEqual(starts[0]);
  }
});

test("what changes something is a button, and only text has underlined links", async ({ page }) => {
  for (const path of ["/docs/", "/docs/widgets/git/", "/docs/your-footer/"]) {
    await open(page, path);
    const underlined = await page.locator(".not-content :is(a:not(p a), button)").evaluateAll((all) => all.filter((element) => getComputedStyle(element).textDecorationLine.includes("underline")).map(({ textContent }) => textContent));
    expect(underlined, path).toEqual([]);
  }
});

test("the bar shows the row that changed, and all rows when pointed at or opened", async ({ page }) => {
  await open(page);
  const rows = bar(page).locator(".yf-rows > span");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toBeVisible();
  await expect(rows.nth(1)).toBeHidden();
  expect((await bar(page).boundingBox())!.height).toBeLessThan(50);

  await example(page, "Git Branch").getByRole("button", { name: "Row 3" }).click();
  await expect(rows.nth(2)).toBeVisible();
  await expect(rows.nth(2)).toContainText("feat/live-docs");
  await expect(rows.nth(0)).toBeHidden();

  await bar(page).hover();
  for (const row of [0, 1, 2]) await expect(rows.nth(row)).toBeVisible();
  await page.mouse.move(600, 300);
  await expect(rows.nth(0)).toBeHidden();
  await bar(page).getByRole("button", { name: "Your footer: show all rows" }).focus();
  await page.keyboard.press("Enter");
  for (const row of [0, 1, 2]) await expect(rows.nth(row)).toBeVisible();
});

test("the bar goes back to the row an undo restores, and follows other tabs", async ({ page, context }) => {
  await open(page);
  const last = bar(page).locator(".yf-rows [data-last] b");
  await example(page, "Git Branch").getByRole("button", { name: "Row 3" }).click();
  await expect(last).toHaveText("Row 3");
  await bar(page).getByRole("button", { name: "Undo" }).click();
  await expect(last).toHaveText("Row 1");
  const other = await context.newPage();
  await open(other);
  await example(other, "Git Root Dir").getByRole("button", { name: "Row 2" }).click();
  await expect(last).toHaveText("Row 2");
});

test("the bar has the colors of the whole footer, also with a theme that goes on from row to row", async ({ page }) => {
  await page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [STORAGE_KEY, JSON.stringify({
    version: 3, lines: [[{ id: "1", type: "model" }], [{ id: "2", type: "custom-text" }], [{ id: "3", type: "version" }]],
    powerline: { enabled: true, theme: "nord", continueThemeAcrossLines: true },
  })]);
  await open(page);
  const colors = (row: string) => page.locator(row).evaluateAll((rows) => rows.map((each) => getComputedStyle(each.querySelector(".fr-block")!).backgroundColor));
  const inBar = await colors(".yf-bar .fr-row");
  await expect(bar(page).locator(".yf-rows b")).toHaveText(["Row 1", "Row 3"]);
  await page.goto("/docs/your-footer/");
  await expect(page.locator(".st-line > .fr-row")).toHaveCount(2);
  expect(inBar).toEqual(await colors(".st-line > .fr-row"));
  expect(new Set(inBar).size).toBe(2);
});

test("the keys of an example are one stop of the Tab key, and so are the rows", async ({ page }) => {
  await open(page);
  const branch = example(page, "Git Branch");
  await branch.locator(".kr-key").first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(branch.locator(".kr-key").nth(1)).toBeFocused();
  const stops: string[] = [];
  while (await branch.evaluate((box) => box.contains(document.activeElement))) {
    stops.push(await page.evaluate(() => document.activeElement!.textContent!));
    await page.keyboard.press("Tab");
  }
  expect(stops).toEqual(["wLongest width", "Row 1", "Remove"]);
});

test("Enter closes a field, and its key has the focus", async ({ page }) => {
  await open(page);
  const branch = example(page, "Git Branch");
  await branch.locator(".kr-name").click();
  for (const last of ["Enter", "Escape"]) {
    await page.keyboard.press("w");
    await expect(branch.getByLabel("Longest width", { exact: true })).toBeFocused();
    await page.keyboard.press(last);
    await expect(branch.locator(".kr-field")).toHaveCount(0);
    await expect(branch.locator(".kr-key", { hasText: "Longest width" })).toBeFocused();
  }
});

test("a slash opens the search, but not while something is typed", async ({ page }) => {
  await open(page);
  await example(page, "Git PR/MR").getByRole("button", { name: /Label$/ }).first().click();
  await page.keyboard.type("/");
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.keyboard.press("Escape");
  await page.keyboard.press("/");
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("the list of headings follows the page, also inside an example", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "/docs/widgets/usage-limits/");
  for (const name of ["5h Usage", "Weekly Usage", "Weekly Reset Timer"]) {
    await example(page, name).evaluate((box) => scrollTo(0, box.getBoundingClientRect().top + scrollY - 100));
    await expect(page.locator('starlight-toc a[aria-current="true"]')).toHaveText(name);
  }
});

test("on a phone no control of an example is cut off", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await open(page);
  const cut = await page.locator(".ex-foot, .seg, .kr-name").evaluateAll((all) => all.filter((box) => box.scrollWidth > box.clientWidth + 1).map((box) => box.textContent));
  expect(cut).toEqual([]);
});

test("the whole card of a widget leads to it", async ({ page }) => {
  await open(page, "/docs/widgets/");
  await page.locator(".wl li", { hasText: "Git Root Dir" }).locator(".fr").click();
  await expect(page).toHaveURL(/\/docs\/widgets\/git\/#git-root-dir$/);
});

test("the links of the sidebar are never behind the bar", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await open(page);
  const links = page.locator(".side-group a");
  await links.first().focus();
  const top = (await bar(page).boundingBox())!.y;
  for (let i = 0; i < await links.count(); i++) {
    const box = await page.evaluate(() => document.activeElement!.getBoundingClientRect().bottom);
    expect(box).toBeLessThanOrEqual(top);
    await page.keyboard.press("Tab");
  }
});

test("the name line says what the keyboard does", async ({ page }) => {
  await open(page);
  const branch = example(page, "Git Branch");
  const hint = branch.locator(".kr-name small span:visible");
  await expect(hint).toHaveText("Click one, then type");
  await branch.locator(".kr-name").click();
  await expect(hint).toHaveText("Keys are live");
  await page.keyboard.press("w");
  await expect(hint).toHaveText("Enter keeps it, Escape puts it back");
});

test("a number out of range says so, and does not reach the footer", async ({ page }) => {
  await open(page, "/docs/widgets/custom/");
  const command = example(page, "Custom Command");
  await command.getByRole("button", { name: "Row 2" }).click();
  const kept = async () => (await saved(page)).lines[1].at(-1).refreshMs;
  await command.getByRole("button", { name: "Run again after" }).click();
  await page.keyboard.type("5");
  await expect(command.locator(".kr-problem")).toHaveText("At least 1000");
  await page.keyboard.press("Enter");
  await expect(command.getByLabel("Run again after", { exact: true })).toBeFocused();
  expect(await kept()).toBeUndefined();
  await page.keyboard.type("000");
  await expect(command.locator(".kr-problem")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(command.locator(".kr-name")).toContainText("refresh: 5");
  expect(await kept()).toBe(5000);
});

test("a number that grows too large leaves the old one, and going on closes the field", async ({ page }) => {
  await open(page, "/docs/widgets/custom/");
  const command = example(page, "Custom Command");
  await command.getByRole("button", { name: "Row 2" }).click();
  const kept = async () => (await saved(page)).lines[1].at(-1).refreshMs;
  await command.getByRole("button", { name: "Run again after" }).click();
  await page.keyboard.type("90000000");
  await expect(command.locator(".kr-problem")).toHaveText("At most 86400000");
  await page.locator("h1").click();
  await expect(command.locator(".kr-field")).toHaveCount(0);
  expect(await kept()).toBeUndefined();

  await command.getByRole("button", { name: "Run again after" }).click();
  await page.keyboard.type("7000");
  await page.locator("h1").click();
  await expect(command.locator(".kr-field")).toHaveCount(0);
  expect(await kept()).toBe(7000);
});

test("a click below an open field reaches its button, although the field goes", async ({ page }) => {
  await open(page);
  const root = example(page, "Git Root Dir");
  await root.getByRole("button", { name: "Longest width" }).click();
  await page.keyboard.type("3");
  const row = (await root.getByRole("button", { name: "Row 2" }).boundingBox())!;
  await page.mouse.move(row.x + row.width / 2, row.y + row.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(80);
  await page.mouse.up();
  await expect(root.getByRole("button", { name: "Row 2" })).toHaveAttribute("aria-pressed", "true");
  await expect(root.locator(".kr-field")).toHaveCount(0);
});

test("what is refused is nothing to undo", async ({ page }) => {
  await open(page, "/docs/widgets/custom/");
  const command = example(page, "Custom Command");
  await command.getByRole("button", { name: "Row 2" }).click();
  await command.getByRole("button", { name: "Run again after" }).click();
  await page.keyboard.type("123");
  await page.keyboard.press("Escape");
  await bar(page).getByRole("button", { name: "Undo" }).click();
  await expect(bar(page).getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(command.locator(".ex-rows")).toContainText("Add to your footer");
});

test("a page that the Back button brings back takes over what has changed since", async ({ page }) => {
  await open(page);
  const root = example(page, "Git Root Dir");
  await root.getByRole("button", { name: "Row 2" }).click();
  // Browsers keep such a page as it was. The test browser does not, so this says what they do.
  const later = await page.evaluate((key) => {
    const settings = JSON.parse(localStorage.getItem(key)!);
    settings.lines = [settings.lines[2], settings.lines[0], []];
    localStorage.setItem(key, JSON.stringify(settings));
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    return settings.lines;
  }, STORAGE_KEY);
  await expect(bar(page).getByRole("button", { name: "Undo" })).toHaveCount(0);
  await root.getByRole("button", { name: "Row 3" }).click();
  const now = (await saved(page)).lines;
  expect(now.slice(0, 2)).toEqual(later.slice(0, 2));
  expect(now[2]).toHaveLength(1);
});

test("in a low window the sidebar shows the page one is on", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 640 });
  await open(page, "/docs/reference/troubleshooting/");
  const current = (await page.locator('.side-group [aria-current="page"]').boundingBox())!;
  expect(current.y + current.height).toBeLessThan((await bar(page).boundingBox())!.y - 24);
});

test("the focus stays with the reader after Undo and Remove", async ({ page }) => {
  await open(page);
  const branch = example(page, "Git Branch");
  await branch.getByRole("button", { name: "Remove" }).focus();
  await page.keyboard.press("Enter");
  await expect(branch.getByRole("button", { name: "Row 1" })).toBeFocused();
  await bar(page).getByRole("button", { name: "Undo" }).focus();
  await page.keyboard.press("Enter");
  await expect(bar(page).getByRole("button", { name: "Undo" })).toHaveCount(0);
  await expect(bar(page).locator(".yf-rows")).toBeFocused();
});

test("the bar names the right rows, whatever they hold", async ({ page }) => {
  await page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [STORAGE_KEY, JSON.stringify({
    version: 3, colorLevel: 0, lines: [[{ id: "1", type: "custom-text" }], [{ id: "2", type: "terminal-width" }], [{ id: "3", type: "custom-text", customText: "codex" }]],
  })]);
  await open(page);
  await expect(bar(page).locator(".yf-rows > span")).toHaveText([/^Row 2Term: \d+$/, "Row 3codex"]);
});

test("the sidebar shows every page on a laptop, and fades when it cannot", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const last = page.locator(".side-group a").last();
  expect((await last.boundingBox())!.y + (await last.boundingBox())!.height).toBeLessThan((await bar(page).boundingBox())!.y);
});

test("the overview explains the part that is chosen", async ({ page }) => {
  await open(page, "/docs/");
  const tells = page.locator(".df-tells");
  await expect(tells).toContainText("Model");
  await page.locator(".df").getByRole("button", { name: "Git Changes" }).click();
  await expect(tells).toContainText("Git changes count");
  await tells.getByRole("link").click();
  await expect(page).toHaveURL(/\/docs\/widgets\/git\/#git-changes$/);
});

test("a theme goes on the footer, and off again", async ({ page }) => {
  await open(page, "/docs/editor/powerline/");
  await page.locator(".tl").scrollIntoViewIfNeeded();
  await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
  const nord = page.getByRole("radio", { name: "Nord", exact: true });
  await nord.click();
  await expect(nord).toBeChecked();
  await expect(bar(page).locator(".fr-shape").first()).toBeVisible();
  expect((await saved(page)).powerline).toMatchObject({ enabled: true, theme: "nord" });
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("radio", { name: "Without Powerline" })).toBeChecked();
  await expect(bar(page).locator(".fr-shape")).toHaveCount(0);
});

test("the search finds a widget", async ({ page }) => {
  test.skip(process.env.PLAYWRIGHT_MODE === "dev", "the search index is made by the build");
  await open(page, "/docs/");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("dialog").getByRole("textbox").or(page.getByRole("dialog").getByRole("searchbox")).first().fill("weekday");
  await expect(page.getByRole("dialog").getByRole("link", { name: /Usage limits/ }).first()).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("dialog").locator(".pagefind-ui__result-link").first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("dialog").getByPlaceholder("Search")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/docs\/widgets\/usage-limits\//);
});

test("Enter right after typing opens the result for these words", async ({ page }) => {
  test.skip(process.env.PLAYWRIGHT_MODE === "dev", "the search index is made by the build");
  // The number of results is there before the results are.
  await page.route("**/pagefind/fragment/**", async (route) => {
    await expect(page.locator(".pagefind-ui__message")).toHaveText(/for weekday$/);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.continue();
  });
  await open(page, "/docs/");
  await page.keyboard.press("/");
  await expect(page.getByRole("dialog").getByPlaceholder("Search")).toBeFocused();
  await page.keyboard.type("weekday");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/docs\/widgets\/usage-limits\//);
});

test("the search does not find the sample values", async ({ page }) => {
  test.skip(process.env.PLAYWRIGHT_MODE === "dev", "the search index is made by the build");
  await open(page, "/docs/");
  await page.keyboard.press("/");
  await page.keyboard.type("0192a7f0");
  await expect(page.locator(".pagefind-ui__message")).toContainText(/for 0192a7f0/);
  // What it finds instead are numbers that begin alike.
  await expect(page.locator(".pagefind-ui__drawer")).not.toContainText("Session ID: 0192");
  expect(await page.locator(".pagefind-ui__result").count()).toBeLessThan(4);
});

test("no page is wider than a phone", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("/docs/");
  const paths = await page.locator('.side-group a[href^="/docs/"]').evaluateAll((links) => links.map((link) => link.getAttribute("href")!));
  expect(paths.length).toBe(23);
  for (const path of paths) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(360);
  }
});

for (const [width, height] of [[1440, 900], [390, 844]] as const) {
  test(`what was added to a cut row stands at the end of the bar, at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    const tail = bar(page).locator("[data-last] .yf-tail");
    const pr = example(page, "Git PR/MR");
    const size = () => bar(page).locator("[data-last] .fr-row").first().evaluate((row) => getComputedStyle(row).fontSize);
    const before = { height: (await bar(page).boundingBox())!.height, size: await size() };
    await pr.getByRole("button", { name: "Row 1" }).click();
    const own = (await pr.locator(".fr-row").first().innerText()).trim().slice(0, 6);
    for (const look of ["plain", "themed"]) {
      if (look === "themed") {
        await page.evaluate((key) => {
          const settings = JSON.parse(localStorage.getItem(key)!);
          localStorage.setItem(key, JSON.stringify({ ...settings, powerline: { ...settings.powerline, enabled: true, theme: "nord" } }));
          dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
        }, STORAGE_KEY);
        await expect(bar(page).locator("[data-last] .fr-block[style*=background]").first()).toBeVisible();
      }
      await expect(tail, look).toContainText(own);
      await expect(bar(page).locator("[data-last] .fr-rows .fr-row")).toContainText("…");
      // In sight, to the right of the row before it, and in the same line.
      const [end, row, all] = [(await tail.boundingBox())!, (await bar(page).locator("[data-last] .fr-rows").boundingBox())!, (await bar(page).boundingBox())!];
      expect(end.x, look).toBeGreaterThanOrEqual(row.x + row.width);
      expect(end.x + end.width, look).toBeLessThanOrEqual(width);
      expect(Math.abs(end.y - row.y), look).toBeLessThan(2);
      expect(all.height, look).toBe(before.height);
      expect(await size()).toBe(before.size);
    }
    // Removed again, nothing is shown in its place.
    await pr.getByRole("button", { name: "Remove" }).click();
    await expect(bar(page).locator(".yf-tail")).toHaveCount(0);
  });
}

test("a widget that can be seen in the bar stands there once", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await example(page, "Git Branch").getByRole("button", { name: "Row 3" }).click();
  await expect(bar(page).locator("[data-last] .fr-row")).toContainText("feat/live-docs");
  await expect(bar(page).locator(".yf-tail")).toHaveCount(0);
});

test("Escape closes the opened rows of the bar", async ({ page }) => {
  await open(page);
  const rows = bar(page).locator(".yf-rows");
  await rows.click();
  await page.mouse.move(600, 300);
  await expect(rows).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(rows).toHaveAttribute("aria-expanded", "false");
});

test("after Reset the field stays open and has the focus", async ({ page }) => {
  await open(page, "/docs/widgets/model/");
  const model = example(page, "Model");
  const field = model.getByLabel("Label", { exact: true });
  await model.getByRole("button", { name: /Label$/ }).first().click();
  for (const by of ["mouse", "keyboard"]) {
    await field.fill("AI: ");
    const reset = model.getByRole("button", { name: "Reset" });
    if (by === "mouse") await reset.click();
    else {
      await reset.focus();
      await page.keyboard.press("Enter");
    }
    await expect(field, by).toHaveValue("Model: ");
    await expect(field, by).toBeFocused();
  }
});

test("a second Escape closes a field with a list, and its value stays", async ({ page }) => {
  await page.goto("/docs/widgets/usage-limits/");
  const reset = example(page, "Weekly Reset Timer");
  await reset.scrollIntoViewIfNeeded();
  await expect(page.locator("astro-island[ssr]", { has: reset })).toHaveCount(0);
  await reset.getByRole("button", { name: "Date and time" }).click();
  const key = reset.getByRole("button", { name: "Time zone" });
  await key.click();
  const search = page.getByRole("combobox", { name: "Search: Time zone" });
  await expect(search).toBeFocused();
  await page.keyboard.type("Tokyo");
  await expect(page.getByRole("option", { name: "Asia/Tokyo" })).toHaveAttribute("data-highlighted", "");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  // Opened again, the first Escape closes only the list.
  await reset.locator(".kr-field .pk-trigger").click();
  // The keyboard goes into the list a moment after it shows.
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(reset.locator(".kr-field")).toHaveCount(1);
  await expect(reset.locator(".kr-field .pk-trigger")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(reset.locator(".kr-field")).toHaveCount(0);
  await expect(key).toBeFocused();
  await key.click();
  await expect(reset.locator(".kr-field .pk-trigger")).toContainText("Asia/Tokyo");
});
