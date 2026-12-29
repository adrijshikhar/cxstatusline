import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { parseSettings } from "../../src/utils/config";
import { previewImport } from "../../src/utils/presets";
import { STORAGE_KEY } from "../src/settings-store";

/** The names of the widgets in a row, also of those below it that do not fit. */
const names = (page: Page, row: number) => page.getByRole("group", { name: `Row ${row}`, exact: true }).locator(".st-piece").evaluateAll((all) => all.map((piece) => piece.getAttribute("aria-label")!));
const expectRow = (page: Page, row: number, expected: readonly string[]) => expect.poll(() => names(page, row)).toEqual(expected);
const piece = (page: Page, name: string) => page.locator(`.st-piece[aria-label="${name}"]`).first();
const line = (page: Page, row: number) => page.locator(".st-line").nth(row - 1);
const top = (page: Page) => page.locator(".st-top");
const add = (page: Page, name: string) => page.getByRole("button", { name: `Add ${name}`, exact: true });
const layout = (page: Page, name: string) => top(page).getByRole("button", { name, exact: true });
const saved = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)!), STORAGE_KEY);
const ROW_1 = ["Model", "Weekly Reset Timer", "Context Bar", "Git Branch", "Git Changes", "Current Working Dir"];

async function open(page: Page, path = "/docs/your-footer/"): Promise<void> {
  await page.goto(path);
  // The dev server reloads its first page once, when it is started for the first time.
  if (process.env.PLAYWRIGHT_MODE === "dev") await page.waitForLoadState("networkidle");
  await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
}
async function theme(page: Page, name: string): Promise<void> {
  await top(page).getByRole("combobox", { name: "Theme" }).click();
  await page.getByRole("option", { name, exact: true }).click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
}
async function middle(page: Page, name: string): Promise<{ x: number; y: number }> {
  const box = (await piece(page, name).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, drop = true): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, from.y + 3);
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await expect(page.locator(".st-ghost")).toHaveCount(1);
  if (!drop) await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(page.locator(".st-ghost")).toHaveCount(0);
}
async function downloaded(page: Page): Promise<ReturnType<typeof parseSettings>> {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download settings" }).click()]);
  expect(file.suggestedFilename()).toBe("cxstatusline.json");
  return parseSettings(readFileSync(await file.path(), "utf8"));
}

test("widgets are dragged inside a row and into another one, and Escape puts them back", async ({ page }) => {
  await open(page);
  await expectRow(page, 1, ROW_1);
  const target = await middle(page, "Context Bar");
  await drag(page, await middle(page, "Model"), { x: target.x + 20, y: target.y });
  await expectRow(page, 1, ["Weekly Reset Timer", "Context Bar", "Model", ...ROW_1.slice(3)]);
  await expect(line(page, 1)).toHaveText(/^Weekly Reset: /);

  await drag(page, await middle(page, "Model"), await middle(page, "Memory Usage"), false);
  expect((await names(page, 1))[2]).toBe("Model");
  const third = await middle(page, "Memory Usage");
  await drag(page, await middle(page, "Model"), { x: third.x - 15, y: third.y });
  await expect.poll(async () => (await names(page, 3))[0]).toBe("Model");
  await expect(line(page, 3)).toHaveText(/^Model: GPT/);
});

test("every widget is chosen where its letters stand, also after a flex separator and with a theme", async ({ page }) => {
  await page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [STORAGE_KEY, JSON.stringify({
    version: 3, lines: [[{ id: "1", type: "model" }, { id: "2", type: "separator" }, { id: "3", type: "git-branch" }, { id: "4", type: "flex-separator" }, { id: "5", type: "version" }], [{ id: "6", type: "version" }]],
  })]);
  await open(page);
  // The default layout stands there until the saved one has taken its place.
  await expectRow(page, 1, ["Model", "Git Branch", "Version"]);
  /** The letters under a button, from the text of the row and where each letter was drawn. */
  const under = (nth: number) => page.locator(".st-lane").first().locator(".st-piece").nth(nth).evaluate((button) => {
    const box = button.getBoundingClientRect(), row = button.parentElement!.querySelector(".fr-row")!;
    let text = "";
    for (const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT); walk.nextNode();) {
      const node = walk.currentNode as Text;
      for (let i = 0; i < node.length; i++) {
        const letter = document.createRange();
        letter.setStart(node, i);
        letter.setEnd(node, i + 1);
        const { left, right } = letter.getBoundingClientRect();
        if ((left + right) / 2 > box.left && (left + right) / 2 < box.right) text += node.data[i];
      }
    }
    return text;
  });
  for (const look of ["None", "Nord"]) {
    if (look !== "None") await theme(page, look);
    expect(await under(0), look).toBe("Model: GPT-5.6 Terra");
    expect(await under(1), look).toBe("⎇ feat/live-docs");
    expect(await under(2), look).toMatch(/^v\d+\.\d+\.\d+$/);
  }
});

test("what does not fit stands below its row, and can be chosen and moved", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await open(page);
  await expect(line(page, 1)).toHaveText(/^Model: .*…\s*$/);
  const below = page.locator(".st-lane").first().locator(".st-rest .st-piece");
  await expect(below.last()).toHaveAttribute("aria-label", "Current Working Dir");
  await expect(page.locator(".st-about")).toHaveText(/a terminal of \d+ columns cuts off\. You can still change it here\.$/, { useInnerText: true });
  await expect(page.locator(".st-rows")).toHaveCSS("border-bottom-width", "0px");
  await below.last().click();
  await expect(page.locator(".st-move")).toBeHidden();
  await expect(page.getByRole("group", { name: "Keys of Current Working Dir" })).toBeVisible();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(line(page, 1)).toHaveText(/^cwd: /);
  await expect(piece(page, "Current Working Dir")).toBeFocused();

  await layout(page, "One row").click();
  await expect(page.locator(".st-about")).toHaveCount(0);
  await expect(below).toHaveCount(0);
});

test("the keyboard moves a widget as in the editor, and says where it is", async ({ page }) => {
  await open(page);
  await piece(page, "Model").click();
  await page.keyboard.press("Enter");
  await expect(page.locator(".st-how")).toContainText("Escape to put it back");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".st > [aria-live]")).toHaveText(`Model: row 1, place 2 of ${ROW_1.length}`);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await names(page, 2))[1]).toBe("Model");
  await expect(piece(page, "Model")).toBeFocused();
  await page.keyboard.press("Delete");
  await expect(piece(page, "Model")).toHaveCount(0);
  await expect(page.locator(".st > [aria-live]")).toHaveText("Model removed, 16 left");
  await top(page).getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await names(page, 2))[1]).toBe("Model");
});

test("Escape gives up a move, and leaves nothing to undo", async ({ page }) => {
  await open(page);
  await piece(page, "Weekly Reset Timer").click();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".st-piece.moving")).toHaveAttribute("aria-label", "Weekly Reset Timer");
  await expect.poll(async () => (await names(page, 2))[2]).toBe("Weekly Reset Timer");
  await page.keyboard.press("Escape");
  await expectRow(page, 1, ROW_1);
  await expect(piece(page, "Weekly Reset Timer")).toBeFocused();
  await expect(top(page).getByRole("button", { name: "Undo" })).toBeDisabled();
});

test("a move ends when the reader goes on to something else, so Escape takes back nothing more", async ({ page }) => {
  await open(page);
  await piece(page, "Weekly Reset Timer").click();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await theme(page, "Nord Aurora");
  await expect(page.locator(".st-piece.moving")).toHaveCount(0);
  await piece(page, "Weekly Reset Timer").focus();
  await page.keyboard.press("Escape");
  await expect(line(page, 1).locator(".fr-shape").first()).toBeVisible();
  expect((await names(page, 2))[1]).toBe("Weekly Reset Timer");
});

test("an added widget says for a moment to which row it went", async ({ page }) => {
  await open(page);
  const badge = (name: string) => add(page, name).locator("small");
  const height = async (name: string) => (await add(page, name).boundingBox())!.height;
  const look = (name: string) => badge(name).evaluate((small) => getComputedStyle(small).backgroundColor);
  await expect(badge("Model")).toHaveText("Row 1");
  const [usual, tall] = [await look("Model"), await height("Model")];
  // Model is in the first row already, and the new one goes to the second.
  await piece(page, "Weekly Usage").click();
  await add(page, "Model").click();
  await expect(badge("Model")).toHaveText("Added to row 2");
  await expect(badge("Model")).toHaveAttribute("aria-hidden", "true");
  expect(await look("Model")).not.toBe(usual);
  expect(await height("Model")).toBe(tall);
  await expect(badge("Model")).toHaveText("Row 1");
  expect(await look("Model")).toBe(usual);

  await add(page, "Version").focus();
  await page.keyboard.press("Enter");
  await expect(badge("Version")).toHaveText("Added to row 2");

  const from = (await add(page, "Tokens Total").boundingBox())!;
  await drag(page, { x: from.x + 30, y: from.y + from.height / 2 }, await middle(page, "Session Name"));
  await expect(badge("Tokens Total")).toHaveText("Added to row 3");
});

test("the arrow leads from the search field into the list, and Enter adds the only widget left", async ({ page }) => {
  await open(page);
  const search = page.getByRole("searchbox", { name: "Search the widgets" });
  await add(page, "Version").focus();
  await search.focus();
  await page.keyboard.press("ArrowDown");
  await expect(add(page, "Version")).toBeFocused();
  await search.fill("git");
  await page.keyboard.press("Enter");
  await expectRow(page, 1, ROW_1);
  await search.fill("root dir");
  await expect(page.locator(".st-add")).toHaveCount(1);
  const added = page.locator('.st-piece[aria-label="Git Root Dir"]');
  // The Enter that ends the composing of a letter is not meant for the list.
  await search.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(added).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(added).toHaveCount(1);
  await expect(search).toHaveValue("root dir");
  await expect(search).toBeFocused();
});

test("after the command is copied the page says what to do with it, until the footer changes", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  const note = top(page).locator(".st-copied");
  await expect(note).toHaveCount(0);
  await top(page).getByRole("button", { name: "Copy command" }).click();
  await expect(note).toHaveText("Paste it into your terminal. It needs cxstatusline 0.28 or later. What happens then");
  await expect(note.getByRole("link", { name: "What happens then" })).toHaveAttribute("href", "#take-it-to-codex");
  const undo = (await top(page).getByRole("button", { name: "Undo" }).boundingBox())!;
  expect((await note.boundingBox())!.y).toBeGreaterThanOrEqual(undo.y + undo.height);
  // The button says "Copied" only for a moment, and the line stays.
  await expect(top(page).getByRole("button", { name: "Copy command" })).toBeVisible();
  await expect(note).toBeVisible();
  await theme(page, "Nord");
  await expect(note).toHaveCount(0);

  await page.locator(".st-command").getByRole("button", { name: "Copy command" }).click();
  await expect(note).toContainText("Paste it into your terminal.");
  // The settings take the command's place on the clipboard.
  await page.getByRole("button", { name: "Copy settings" }).click();
  await expect(note).toHaveCount(0);

  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("no")); });
  await layout(page, "Git").click();
  await expect(note).toHaveCount(0);
  await top(page).getByRole("button", { name: "Copy command" }).click();
  await expect(note).toHaveText("Your browser did not allow copying. Select the command below and copy it yourself.");
  await expect(note.getByRole("link", { name: "Select the command below" })).toHaveAttribute("href", "#take-it-to-codex");
});

for (const [width, height] of [[1440, 900], [1440, 600], [390, 844]] as const) {
  test(`the list of time zones opens below its button, at ${width} by ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    await piece(page, "Weekly Reset Timer").click();
    const keys = page.getByRole("group", { name: "Keys of Weekly Reset Timer" });
    await keys.getByRole("button", { name: "Date and time" }).click();
    await keys.getByRole("button", { name: "Time zone" }).click();
    await expect(page.getByRole("listbox")).toBeVisible();
    const trigger = keys.locator(".kr-field .pk-trigger");
    await expect.poll(async () => {
      const [list, button] = [(await page.locator(".pk-popup").boundingBox())!, (await trigger.boundingBox())!];
      return { below: list.y >= button.y + button.height, inSight: list.y + list.height <= height, usable: list.height >= 250 };
    }).toEqual({ below: true, inSight: true, usable: true });
  });
}

test("on a very low window the list of time zones leaves its button below the header", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 320 });
  await open(page);
  await piece(page, "Weekly Reset Timer").click();
  const keys = page.getByRole("group", { name: "Keys of Weekly Reset Timer" });
  await keys.getByRole("button", { name: "Date and time" }).click();
  await keys.getByRole("button", { name: "Time zone" }).click();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  const trigger = keys.locator(".kr-field .pk-trigger");
  // Opened again in the middle of the window, where nothing else scrolls it back.
  await trigger.evaluate((button) => scrollBy({ top: button.getBoundingClientRect().top - 150, behavior: "instant" }));
  await trigger.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  const header = (await page.locator("header.header").boundingBox())!;
  expect((await trigger.boundingBox())!.y).toBeGreaterThanOrEqual(header.y + header.height);
});

test("letting go far from the rows moves nothing", async ({ page }) => {
  await open(page);
  const from = await middle(page, "Model");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 30, { steps: 3 });
  await expect(page.locator(".st-mark")).toHaveCount(1);
  await page.mouse.move(40, 600, { steps: 3 });
  await expect(page.locator(".st-ghost")).toHaveCount(1);
  await expect(page.locator(".st-mark")).toHaveCount(0);
  await page.mouse.up();
  await expectRow(page, 1, ROW_1);
});

test("the arrows go along a row and between rows, Home and End to its ends", async ({ page }) => {
  await open(page);
  await piece(page, "Context Bar").click();
  for (const [key, name] of [["ArrowDown", "Weekly Usage"], ["ArrowDown", "Codex Session ID"], ["ArrowUp", "Weekly Usage"], ["Home", "Thinking Effort"], ["End", "Tokens Cached"], ["ArrowRight", "Memory Usage"]] as const) {
    await page.keyboard.press(key);
    await expect(piece(page, name), key).toBeFocused();
  }
});

test("removing a widget leaves the focus on the next one", async ({ page }) => {
  await open(page);
  await piece(page, "Weekly Reset Timer").click();
  await page.getByRole("button", { name: "Remove Weekly Reset Timer" }).click();
  await expectRow(page, 1, ROW_1.filter((name) => name !== "Weekly Reset Timer"));
  await expect(piece(page, "Context Bar")).toBeFocused();
});

test("the keys of the chosen widget work on the whole page, but not from other controls", async ({ page }) => {
  await open(page);
  const label = /Model: /;
  await expect(line(page, 1)).toHaveText(label);
  const intro = page.locator(".sl-markdown-content > p").first();
  for (const beside of [() => page.locator("h1").click(), () => intro.click(), () => page.mouse.click(1275, 400)]) {
    await beside();
    await page.keyboard.press("r");
    await expect(line(page, 1)).not.toHaveText(label);
    await page.keyboard.press("r");
    await expect(line(page, 1)).toHaveText(label);
  }
  // Also with the widget itself, which keeps the focus.
  await piece(page, "Model").click();
  await page.keyboard.press("r");
  await expect(line(page, 1)).not.toHaveText(label);
  await expect(piece(page, "Model")).toBeFocused();
  await page.keyboard.press("r");
  for (const control of [layout(page, "Git"), page.getByRole("link", { name: "Lines" }).first(), add(page, "Model"), page.getByRole("textbox", { name: "Command" })]) {
    await control.focus();
    await page.keyboard.press("r");
    await expect(line(page, 1)).toHaveText(label);
  }
  await page.getByRole("searchbox", { name: "Search the widgets" }).fill("r");
  await expect(line(page, 1)).toHaveText(label);
  // Nor when the rows cannot be seen.
  await page.getByRole("heading", { name: "Take it to Codex" }).click();
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await expect.poll(() => page.locator(".st-rows").evaluate((rows) => rows.getBoundingClientRect().bottom)).toBeLessThan(0);
  await page.keyboard.press("r");
  await expect(line(page, 1)).toHaveText(label);
});

test("a layout is there at once, keeps the theme, and Undo or Ctrl+Z brings the old one back", async ({ page }) => {
  await open(page);
  await expect(layout(page, "Default")).toHaveAttribute("aria-pressed", "true");
  await theme(page, "Nord");
  await layout(page, "Git").click();
  await expectRow(page, 1, ["Current Working Dir", "Git Branch", "Git Changes", "Git PR/MR"]);
  await expectRow(page, 2, ["Model", "Context %", "Weekly Usage"]);
  await expect(layout(page, "Git")).toHaveAttribute("aria-pressed", "true");
  await expect(line(page, 1).locator(".fr-shape").first()).toBeVisible();
  await page.keyboard.press("Control+z");
  await expectRow(page, 1, ROW_1);
  await layout(page, "Empty").click();
  await expect(page.locator(".st-how")).toHaveText("Your footer is empty. Add a widget below.");
  await top(page).getByRole("button", { name: "Undo" }).click();
  await expectRow(page, 1, ROW_1);
  // In a field it takes back what was typed there.
  await page.getByRole("searchbox", { name: "Search the widgets" }).fill("git");
  await page.keyboard.press("Control+z");
  await expect(line(page, 1).locator(".fr-shape").first()).toBeVisible();
});

test("a new widget comes after the chosen one, or where it is dragged", async ({ page }) => {
  await open(page);
  await piece(page, "Model").click();
  await add(page, "Git Root Dir").click();
  await expectRow(page, 1, ["Model", "Git Root Dir", ...ROW_1.slice(1)]);
  await expect(piece(page, "Git Root Dir")).toHaveAttribute("aria-pressed", "true");
  await expect(add(page, "Git Root Dir")).toContainText("Row 1");
  await expect(page.locator(".st > [aria-live]")).toHaveText("Git Root Dir added: row 1, place 2 of 7");

  const from = (await add(page, "Tokens Total").boundingBox())!;
  const to = await middle(page, "Session Name");
  await drag(page, { x: from.x + 30, y: from.y + from.height / 2 }, { x: to.x - 40, y: to.y });
  await expect.poll(async () => (await names(page, 3)).slice(0, 3)).toEqual(["Memory Usage", "Tokens Total", "Session Name"]);
  expect((await names(page, 1)).includes("Tokens Total")).toBe(false);
  // The keyboard adds right after a drag, too.
  await add(page, "Version").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('.st-piece[aria-label="Version"]')).toHaveCount(2);
});

test("a widget is let go before the one it is shown before, also when one without a value stands between them", async ({ page }) => {
  await page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [STORAGE_KEY, JSON.stringify({
    version: 3, lines: [[{ id: "1", type: "model" }, { id: "2", type: "separator" }, { id: "3", type: "custom-text" }, { id: "4", type: "separator" }, { id: "5", type: "version" }], [{ id: "6", type: "git-branch" }]],
  })]);
  await open(page);
  await expect(page.locator(".st-rest")).toContainText("Custom Text: nothing to show yet");
  await expect(page.locator(".st-about")).toHaveCount(0);
  const to = await middle(page, "Version");
  await drag(page, await middle(page, "Git Branch"), { x: to.x - 10, y: to.y });
  await expect.poll(async () => (await saved(page)).lines[0].map(({ type }: { type: string }) => type).filter((type: string) => type !== "separator")).toEqual(["model", "custom-text", "git-branch", "version"]);
});

test("the list is searched by what a widget does, and is one stop for the Tab key", async ({ page }) => {
  await open(page);
  const search = page.getByRole("searchbox", { name: "Search the widgets" });
  await expect(page.locator(".st-add")).toHaveCount(34);
  // A bar stays plain text, so that a narrow list can cut inside it.
  await expect(add(page, "Context Bar").locator(".fr-row")).toContainText("█");
  await expect(add(page, "Context Bar").locator(".fr-cells")).toHaveCount(0);
  for (const [words, name] of [["pull request", "Git PR/MR"], ["ram", "Memory Usage"], ["elapsed", "Session Clock"], ["cached", "Tokens Cached"]] as const) {
    await search.fill(words);
    await expect(add(page, name), words).toBeVisible();
    expect(await page.locator(".st-add").count(), words).toBeLessThan(5);
  }
  await search.fill("zzz");
  await expect(page.getByText("Nothing found. Try “git” or “tokens”.")).toBeVisible();
  await search.fill("");
  await page.keyboard.press("Tab");
  await expect(add(page, "Model")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(add(page, "Tokens Input")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(piece(page, "Tokens Output")).toHaveCount(1);
  await expect(add(page, "Tokens Output")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator(".st-add:focus")).toHaveCount(0);
});

test("the command takes the footer along, and cxstatusline reads it", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  await piece(page, "Model").click();
  await page.keyboard.press("e");
  await page.keyboard.type("it's \\ mine");
  await page.keyboard.press("Enter");
  await layout(page, "Limits").focus();
  await theme(page, "Nord Aurora");
  await top(page).getByRole("button", { name: "Copy command" }).click();
  await expect(top(page).getByRole("button", { name: "Copied" })).toBeVisible();
  const command = await page.evaluate(() => navigator.clipboard.readText());
  await expect(page.getByRole("textbox", { name: "Command" })).toHaveText(command);
  const [, text] = /^cxstatusline import '([^'\\]*(?:\\[^\\'][^'\\]*)*)'$/.exec(command)!;
  const { settings } = previewImport(JSON.parse(text!));
  expect(settings.powerline).toMatchObject({ enabled: true, theme: "nord-aurora" });
  const { settings: file } = await downloaded(page);
  const plain = ({ lines, ...rest }: typeof file) => ({ ...rest, lines: lines.map((row) => row.map(({ id: _, ...item }) => item)) });
  expect(plain(settings)).toEqual(plain(file));
  expect(JSON.stringify(settings)).toContain("it's \\\\ mine");
});

test("options, theme and new widgets end up in the file, and cxstatusline accepts it", async ({ page }) => {
  await open(page);
  await piece(page, "Git Branch").click();
  await page.getByRole("group", { name: "Keys of Git Branch" }).getByRole("button", { name: "Short" }).click();
  await theme(page, "Nord Aurora");
  await add(page, "Git Root Dir").click();
  const { settings, error } = await downloaded(page);
  expect(error).toBeFalsy();
  expect(settings.powerline).toMatchObject({ enabled: true, theme: "nord-aurora" });
  const widgets = settings.lines[0]!.filter(({ type }) => type !== "separator");
  expect(widgets.find(({ type }) => type === "git-branch")!.metadata).toEqual({ fishStyle: "true" });
  expect(widgets[4]!.type).toBe("git-root-dir");
});

test("a time zone is found by typing, whose letters are not taken for keys of the widget", async ({ page }) => {
  await open(page);
  await piece(page, "Weekly Reset Timer").click();
  const keys = page.getByRole("group", { name: "Keys of Weekly Reset Timer" });
  await keys.getByRole("button", { name: "Date and time" }).click();
  await keys.getByRole("button", { name: "Time zone" }).click();
  await expect(page.getByRole("combobox", { name: "Search: Time zone" })).toBeFocused();
  await page.keyboard.type("Toky");
  await page.getByRole("option", { name: /Tokyo/ }).click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
  const { settings } = await downloaded(page);
  expect(settings.lines.flat().find(({ type }) => type === "weekly-reset-timer")!.metadata).toMatchObject({ absolute: "true", timezone: "Asia/Tokyo" });
});

test("letters on a closed list are in its search field already, so none is lost", async ({ page }) => {
  await open(page);
  await piece(page, "Weekly Reset Timer").click();
  const keys = page.getByRole("group", { name: "Keys of Weekly Reset Timer" });
  await keys.getByRole("button", { name: "Date and time" }).click();
  await keys.getByRole("button", { name: "Time zone" }).click();
  await expect(page.getByRole("combobox", { name: "Search: Time zone" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await keys.getByRole("combobox").focus();
  await page.keyboard.type("Tokyo");
  await expect(page.getByRole("combobox", { name: "Search: Time zone" })).toHaveValue("Tokyo");
  await expect(page.getByRole("option", { name: /Tokyo/ })).toHaveAttribute("data-highlighted", "");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  const { settings } = await downloaded(page);
  expect(settings.lines.flat().find(({ type }) => type === "weekly-reset-timer")!.metadata).toMatchObject({ timezone: "Asia/Tokyo" });
});

test("an emptied footer says so, cannot be taken away, and the default comes back", async ({ page }) => {
  await open(page);
  await layout(page, "One row").click();
  await piece(page, "Model").click();
  while (await page.locator(".st-piece").count()) await page.keyboard.press("Delete");
  await expect(page.locator(".st-how")).toHaveText("Your footer is empty. Add a widget below.");
  await expect(page.getByRole("searchbox", { name: "Search the widgets" })).toBeFocused();
  await expect(page.getByRole("textbox", { name: "Command" })).toHaveText("Add a widget first.");
  for (const name of ["Copy command", "Download settings", "Copy settings"]) await expect(page.getByRole("button", { name }).first()).toBeDisabled();
  await add(page, "Version").click();
  await expectRow(page, 1, ["Version"]);
  await layout(page, "Default").click();
  await expectRow(page, 1, ROW_1);
});

test("copy gives the same settings as the file, and says when it cannot", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page);
  await page.getByRole("button", { name: "Copy settings" }).click();
  await expect(page.locator(".st-other").getByRole("button", { name: "Copied" })).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(parseSettings(text)).toEqual(await downloaded(page));
  await expect(page.getByRole("button", { name: "Copy settings" })).toBeVisible();
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error("no")); });
  await page.getByRole("button", { name: "Copy settings" }).click();
  await expect(page.locator(".st-other [role=status]")).toContainText("please download");
  await top(page).getByRole("button", { name: "Copy command" }).click();
  await expect(top(page).getByRole("button", { name: "Not copied" })).toBeVisible();
});

test("letters keep their size, whatever the width and the theme", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await open(page);
  const rows = page.locator(".st-rows");
  const size = () => line(page, 1).locator(".fr-row").evaluate((row) => getComputedStyle(row).fontSize);
  const before = await size();
  await theme(page, "Nord");
  await expect(line(page, 1).locator(".fr-shape").first()).toBeVisible();
  expect(await size()).toBe(before);
  expect(await rows.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  await theme(page, "None");
  await page.setViewportSize({ width: 1900, height: 800 });
  expect(await size()).toBe(before);
});

test("only symbols get cells of their own, letters keep their size", async ({ page }) => {
  // One é composed and one decomposed, and a symbol with its variation selector.
  await page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [STORAGE_KEY, JSON.stringify({
    version: 3, lines: [[{ id: "1", type: "custom-text", customText: "Caf\u00e9 cafe\u0301 \u00dcber \u65e5\u672c \u26a0\ufe0f \u2387" }]],
  })]);
  await open(page);
  await expectRow(page, 1, ["Custom Text"]);
  const row = line(page, 1).locator(".fr-row");
  await expect(row.locator(".fr-cells")).toHaveText(["\u26a0\ufe0f", "\u2387"]);
  const sizes = await row.evaluate((element) => {
    const found = new Set<string>();
    for (const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT); walk.nextNode();) {
      const node = walk.currentNode as Text;
      if (/\p{L}/u.test(node.data)) found.add(getComputedStyle(node.parentElement!).fontSize);
    }
    return [getComputedStyle(element).fontSize, ...found];
  });
  expect(new Set(sizes).size).toBe(1);
  // Wide letters still fill two cells each, so that what follows stands where it is chosen.
  const cell = await page.locator(".fr-ruler").first().evaluate((ruler) => ruler.getBoundingClientRect().width / 50);
  expect((await row.locator(".fr-wide").boundingBox())!.width / cell).toBeCloseTo(4, 1);
});

test("a flex separator pushes to the right edge, and the width widget knows the room", async ({ page }) => {
  await page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [STORAGE_KEY, JSON.stringify({
    version: 3, lines: [[{ id: "1", type: "model" }, { id: "2", type: "flex-separator" }, { id: "3", type: "version" }], [{ id: "4", type: "terminal-width" }]],
  })]);
  await page.setViewportSize({ width: 1100, height: 800 });
  await open(page);
  await expectRow(page, 1, ["Model", "Version"]);
  const row = line(page, 1).locator(".fr-row");
  const edges = await row.evaluate((element) => [element.getBoundingClientRect().right, element.lastElementChild!.getBoundingClientRect().right]);
  const letter = await page.locator(".fr-ruler").first().evaluate((ruler) => ruler.getBoundingClientRect().width / 50);
  // The width widget makes cxstatusline lay the row out itself, six columns early.
  expect(edges[0]! - edges[1]!).toBeGreaterThanOrEqual(0);
  expect(edges[0]! - edges[1]!).toBeLessThan(8 * letter);
  await expect(line(page, 2)).toHaveText(/^Term: (8\d|9\d|1[01]\d)$/);
});

test("a row that cxstatusline cuts itself is explained too", async ({ page }) => {
  await page.addInitScript(([key, value]) => localStorage.setItem(key!, value!), [STORAGE_KEY, JSON.stringify({
    version: 3, lines: [[{ id: "1", type: "terminal-width" }, { id: "2", type: "separator" }, { id: "3", type: "custom-text", customText: "long ".repeat(40) }, { id: "4", type: "separator" }, { id: "5", type: "version" }]],
  })]);
  await page.setViewportSize({ width: 1100, height: 800 });
  await open(page);
  await expect(page.locator(".st-about")).toHaveText(/a terminal of \d+ columns cuts off/);
});

test("this page has no second footer at the bottom, and other pages have no copy button", async ({ page }) => {
  await open(page);
  await expect(page.locator(".yf-bar")).toHaveCount(0);
  await page.goto("/docs/widgets/git/");
  await expect(page.locator(".yf-bar")).toHaveCount(1);
  await expect(page.getByRole("button", { name: /Copy|Download/ })).toHaveCount(0);
});

for (const width of [320, 390]) {
  test(`the rows fit a phone of ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    // Nor is one of the layouts cut off by the edge of the box.
    const edge = (await page.locator(".st").boundingBox())!;
    for (const button of await top(page).getByRole("button").all()) {
      const box = (await button.boundingBox())!;
      expect(box.x + box.width, (await button.textContent())!).toBeLessThanOrEqual(edge.x + edge.width);
    }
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
    const start = await names(page, 1);
    const at = await middle(page, "Model");
    await swipe(page, at, { x: at.x, y: at.y - 200 }, 0);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
    expect(await names(page, 1)).toEqual(start);
  });

  test("a widget that is held is lifted, and dragged without scrolling", async ({ page }) => {
    await open(page);
    const third = await middle(page, "Memory Usage");
    await swipe(page, await middle(page, "Model"), { x: third.x - 40, y: third.y }, 400);
    await expect.poll(async () => (await names(page, 3))[0]).toBe("Model");
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });

  test("the buttons that move a widget stand right under the rows, before the hints", async ({ page }) => {
    await open(page);
    await expect(page.locator(".st-move")).toHaveCount(1);
    await expect(page.locator(".st-rows + .st-move + .st-about + .st-how")).toHaveCount(1);
    await expect(page.locator(".st-about")).toHaveText(/^… stands for what does not fit in \d+ columns\. Your terminal is probably wider\.$/, { useInnerText: true });
    const [rows, move] = [(await page.locator(".st-rows").boundingBox())!, (await page.locator(".st-move").boundingBox())!];
    expect(Math.abs(move.y - rows.y - rows.height)).toBeLessThanOrEqual(1);
  });

  test("buttons move a widget too, and are off where there is no way", async ({ page }) => {
    await open(page);
    await expect(page.getByRole("button", { name: "Move up" })).toBeDisabled();
    await page.getByRole("button", { name: "Move right" }).click();
    await expect.poll(async () => (await names(page, 1))[1]).toBe("Model");
    await page.getByRole("button", { name: "Move down" }).click();
    await expect.poll(async () => (await names(page, 2))[1]).toBe("Model");
  });

  for (const [row, name] of [[1, "Model"], [3, "Memory Usage"]] as const) {
    test(`after a tap on a widget of row ${row} all of its keys can be seen`, async ({ page }) => {
      // Without the slow scroll, so that the page can be put back before the tap that counts.
      await page.emulateMedia({ reducedMotion: "reduce" });
      await open(page);
      // Another one first: Model is chosen from the start.
      await piece(page, "Context Bar").tap();
      await expect(page.locator(".st .kr")).toHaveAccessibleName("Keys of Context Bar");
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => { scrollTo(0, 0); done(); })));
      await piece(page, name).tap();
      const keys = page.locator(".st .kr");
      await expect(keys).toHaveAccessibleName(`Keys of ${name}`);
      await expect.poll(async () => { const box = (await keys.boundingBox())!; return box.y + box.height; }).toBeLessThanOrEqual(844);
      expect((await piece(page, name).boundingBox())!.y).toBeGreaterThanOrEqual(80);
    });
  }

  test("Reset leaves the field open, with the focus", async ({ page }) => {
    await open(page);
    await piece(page, "Model").tap();
    const keys = page.getByRole("group", { name: "Keys of Model" });
    await keys.getByRole("button", { name: /Label$/ }).first().tap();
    const field = keys.getByLabel("Label", { exact: true });
    await field.fill("AI: ");
    await keys.getByRole("button", { name: "Reset" }).tap();
    await expect(field).toHaveValue("Model: ");
    await expect(field).toBeFocused();
  });

  test("every text field has letters large enough that the phone does not zoom in", async ({ page }) => {
    await page.goto("/docs/widgets/git/");
    const branch = page.locator(".ex", { has: page.getByRole("group", { name: "Keys of Git Branch", exact: true }) });
    await branch.scrollIntoViewIfNeeded();
    await expect(page.locator("astro-island[ssr]", { has: branch })).toHaveCount(0);
    await branch.getByRole("button", { name: "Longest width" }).tap();
    await expect(branch.getByLabel("Longest width", { exact: true })).toHaveCSS("font-size", "16px");
    await open(page);
    await piece(page, "Weekly Reset Timer").tap();
    const keys = page.getByRole("group", { name: "Keys of Weekly Reset Timer" });
    await keys.getByRole("button", { name: "Date and time" }).tap();
    await keys.getByRole("button", { name: "Time zone" }).tap();
    await expect(page.getByRole("combobox", { name: "Search: Time zone" })).toHaveCSS("font-size", "16px");
  });
});

test("a click with a mouse on a wide window does not scroll the page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 500 });
  await open(page);
  await piece(page, "Memory Usage").click();
  await expect(page.locator(".st .kr")).toHaveAccessibleName("Keys of Memory Usage");
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

for (const query of ["kolkata", "india"]) {
  test(`a time zone is found by "${query}", although the browser calls it otherwise`, async ({ page }) => {
    await open(page);
    await piece(page, "Weekly Reset Timer").click();
    const keys = page.getByRole("group", { name: "Keys of Weekly Reset Timer" });
    await keys.getByRole("button", { name: "Date and time" }).click();
    await keys.getByRole("button", { name: "Time zone" }).click();
    await expect(page.getByRole("combobox", { name: "Search: Time zone" })).toBeFocused();
    await page.keyboard.type(query);
    // Also before the zones of Indiana, whose names have the letters of "india".
    await expect(page.getByRole("option").first()).toHaveText(/Asia\/(Calcutta|Kolkata)/);
    await expect(page.getByRole("option").first()).toHaveAttribute("data-highlighted", "");
  });
}

test("Undo chooses the widget it brings back, and the keyboard goes to it", async ({ page }) => {
  await open(page);
  await piece(page, "Context Bar").click();
  await page.keyboard.press("Delete");
  await expect(piece(page, "Git Branch")).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(piece(page, "Context Bar")).toHaveAttribute("aria-pressed", "true");
  await expect(piece(page, "Context Bar")).toBeFocused();

  // From nowhere too.
  await page.keyboard.press("Delete");
  await piece(page, "Git Branch").evaluate((button: HTMLElement) => button.blur());
  await page.keyboard.press("Control+z");
  await expect(piece(page, "Context Bar")).toBeFocused();

  // A move is taken back, and the moved one is chosen, not its neighbor.
  await piece(page, "Model").click();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await piece(page, "Context Bar").click();
  await page.keyboard.press("Control+z");
  await expect(piece(page, "Model")).toHaveAttribute("aria-pressed", "true");
  await expect(piece(page, "Model")).toBeFocused();

  // Undo ends a move even if it keeps the same widget selected.
  await page.keyboard.press("r");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Control+z");
  await expect(page.locator(".st-how")).not.toContainText("Arrow keys move it");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Escape");
  await expect(line(page, 1)).toHaveText(/^Model: GPT/);

  // The button keeps the focus it is clicked with.
  await piece(page, "Context Bar").click();
  await page.keyboard.press("Delete");
  const button = top(page).getByRole("button", { name: "Undo" });
  await button.click();
  await expect(piece(page, "Context Bar")).toHaveAttribute("aria-pressed", "true");
  await expect(button).toBeFocused();
});

test("the full editor is one link away, but not where the landing page has none", async ({ page }) => {
  await open(page);
  const full = page.getByRole("link", { name: "Open in the full editor" });
  await expect(full).toHaveAttribute("href", "/?edit#playground");
  await page.setViewportSize({ width: 768, height: 900 });
  await expect(full).toBeHidden();
  await page.setViewportSize({ width: 769, height: 900 });
  await expect(full).toBeVisible();
});

test("Undo that chooses another widget ends a move", async ({ page }) => {
  await open(page);
  await piece(page, "Model").click();
  await page.keyboard.press("Delete");
  await piece(page, "Git Branch").click();
  await page.keyboard.press("Enter");
  await expect(page.locator(".st-how")).toContainText("Arrow keys move it");
  await page.keyboard.press("Control+z");
  await expect(piece(page, "Model")).toBeFocused();
  await expect(page.locator(".st-how")).not.toContainText("Arrow keys move it");
  // Nor does it go on when its widget is chosen again.
  for (let step = 0; step < 3; step++) await page.keyboard.press("ArrowRight");
  await expect(piece(page, "Git Branch")).toBeFocused();
  await expect(page.locator(".st-how")).not.toContainText("Arrow keys move it");
});

test("a time zone is found by the name it has now", async ({ page }) => {
  await open(page);
  await piece(page, "Weekly Reset Timer").click();
  const keys = page.getByRole("group", { name: "Keys of Weekly Reset Timer" });
  await keys.getByRole("button", { name: "Date and time" }).click();
  await keys.getByRole("button", { name: "Time zone" }).click();
  await expect(page.getByRole("combobox", { name: "Search: Time zone" })).toBeFocused();
  await page.keyboard.type("eastern standard");
  // It kept Central time until 2015.
  await expect(page.getByRole("option", { name: "America/Cancun" })).toBeAttached();
});
