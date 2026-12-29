import { expect, test, type Page } from "@playwright/test";
import { DEFAULT_SETTINGS } from "../../src/types/Settings";
import packageJson from "../../package.json" with { type: "json" };

/** The tool's default, in the colour level that lets the editor take hex colours. */
const defaultLayout = { ...DEFAULT_SETTINGS, colorLevel: 3 };
const storageKey = "cxstatusline.playground.settings.v1";
const retired = /patch|prebuilt|pre-built|compil|--codex-version/i;
const supportedVersionsUrl = "https://github.com/adrijshikhar/cxstatusline#%EF%B8%8F-supported-versions";

async function waitForEditor(page: Page): Promise<void> {
  await expect(page.locator("#playground-skeleton")).toBeHidden();
  if (await page.locator("#edit").isVisible()) await page.locator("#edit").click();
  await expect(page.locator("#terminal .xterm"), "desktop mount").toHaveCount(1);
  await expect(page.locator("#terminal")).toContainText("Main Menu", { timeout: 15_000 });
  await expect(page.locator("#terminal")).not.toHaveAttribute("inert", "");
}

async function terminalKeys(page: Page, keys: readonly string[]): Promise<void> {
  await page.locator("#terminal .xterm-helper-textarea").focus();
  for (const key of keys) {
    await page.keyboard.press(key);
    await page.waitForTimeout(50);
  }
}

test("mobile stays static and does not touch the playground runtime", async ({ page }) => {
  const requests: string[] = [];
  let storageReads = 0;
  let storageWrites = 0;
  page.on("request", (request) => requests.push(request.url()));
  await page.addInitScript((key) => {
    const getItem = Storage.prototype.getItem;
    const setItem = Storage.prototype.setItem;
    Object.defineProperty(window, "__storageAudit", { value: { reads: 0, writes: 0 }, writable: false });
    Storage.prototype.getItem = function (name) { if (name === key) (window as any).__storageAudit.reads += 1; return getItem.call(this, name); };
    Storage.prototype.setItem = function (name, value) { if (name === key) (window as any).__storageAudit.writes += 1; return setItem.call(this, name, value); };
  }, storageKey);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/");
  await expect(page.locator("#desktop-playground")).toBeHidden();
  await expect(page.locator("#playground")).toBeHidden();
  await expect(page.locator("#mobile-playground")).toHaveCount(0);
  await expect(page.locator("#mobile-statusline-example")).toContainText("Codex");
  ({ reads: storageReads, writes: storageWrites } = await page.evaluate(() => (window as any).__storageAudit));
  expect(storageReads).toBe(0);
  expect(storageWrites).toBe(0);
  expect(requests.some((url) => /playground|xterm/i.test(url))).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-artifacts/task4-mobile.png", fullPage: true });
});

test("release metadata shows one refreshed npm version", async ({ page }) => {
  let releaseRequested!: () => void;
  const releaseRequest = new Promise<void>((resolve) => { releaseRequested = resolve; });
  await page.route("https://registry.npmjs.org/cxstatusline/latest", async (route) => {
    await releaseRequest;
    await route.fulfill({ json: { version: "9.9.9" } });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator("#release-version")).toHaveText(`v${packageJson.version}`);
  await expect(page.locator("#release-sync")).toHaveText("refreshing");
  releaseRequested();
  await expect(page.locator("#release-version")).toHaveText("v9.9.9");
  await expect(page.locator("#release-sync")).toHaveText("live");
});

test("compatibility states one Codex minimum and lists no builds", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const compatibility = page.locator("#compatibility");
  await expect(compatibility.getByRole("heading")).toHaveText("Requirements.");
  await expect(compatibility).toContainText("0.178.0 or later");
  expect(new Set((await compatibility.innerText()).match(/\b0\.\d{3}\.\d+/g))).toEqual(new Set(["0.178.0"]));
  await expect(compatibility.getByRole("link", { name: "Supported versions on GitHub" })).toHaveAttribute("href", supportedVersionsUrl);
  await expect(page.locator('a[href*="template="]')).toHaveCount(0);
});

test("no page text mentions the retired installer", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  for (const selector of ["#terminal-hero .intro", "#features", "#install", "#compatibility", ".site-footer"]) {
    expect(await page.locator(selector).innerText()).not.toMatch(retired);
  }
  for (const section of ["#install", "#faq"]) {
    const triggers = page.locator(`${section} [data-slot="accordion-trigger"]`);
    for (let index = 0; index < await triggers.count(); index += 1) {
      // Retried because the accordion may not be hydrated yet; only one item stays open.
      await expect(async () => {
        if (await triggers.nth(index).getAttribute("aria-expanded") !== "true") await triggers.nth(index).click();
        await expect(triggers.nth(index)).toHaveAttribute("aria-expanded", "true", { timeout: 500 });
      }).toPass();
      expect(await page.locator(section).innerText()).not.toMatch(retired);
    }
  }
  const versions = page.locator("#faq").getByRole("button", { name: "Which versions are supported?" });
  await versions.click();
  await expect(page.locator('#faq a[href*="supported-versions"]')).toHaveAttribute("href", supportedVersionsUrl);
});

test("desktop downloads default settings before any edit", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator("#playground-skeleton")).toBeHidden();
  await expect(page.locator("#chat-preview")).toBeVisible();
  await expect(page.locator("#download")).toBeEnabled();
  const defaultDownload = await Promise.all([page.waitForEvent("download"), page.locator("#download").click()]);
  const defaultSettings = JSON.parse(await defaultDownload[0].createReadStream().then(async (stream) => { let text = ""; for await (const chunk of stream!) text += chunk; return text; }));
  expect(defaultSettings).toEqual(defaultLayout);
});

test("desktop mounts once, opens the saved editor, reloads, and downloads", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto("/");
  await waitForEditor(page);
  const preset = defaultLayout;
  await page.evaluate(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), { key: storageKey, value: preset });
  await page.reload();
  await expect(page.locator("#status")).toContainText("Saved in this browser");
  await expect(page.locator("#chat-preview")).toBeVisible();
  await page.locator("#edit").click();
  await waitForEditor(page);
  await expect(page.locator("#terminal")).toContainText("Main Menu");
  await page.reload();
  await expect(page.locator("#status")).toContainText("Saved in this browser");
  await expect(page.locator("#desktop-playground")).toBeVisible();
  await expect(page.locator("#download")).toContainText("Export");
  const frame = await page.locator("body").boundingBox();
  expect(frame?.width).toBe(1440);
  expect((await page.locator(".first-screen").boundingBox())?.height).toBeLessThanOrEqual(900);
  expect((await page.locator(".terminal-window").boundingBox())?.width).toBeGreaterThan(1_320);
  await page.screenshot({ path: "test-artifacts/task4-desktop.png", fullPage: true });

  await expect(page.locator("#download")).toContainText("Export");
  const download = await Promise.all([page.waitForEvent("download"), page.locator("#download").click()]);
  expect(download[0].suggestedFilename()).toBe("cxstatusline-settings.json");
  expect(JSON.parse(await download[0].createReadStream().then(async (stream) => { let text = ""; for await (const chunk of stream!) text += chunk; return text; }))).toHaveProperty("version");
  expect(pageErrors).toEqual([]);
  expect(await page.locator("#terminal .xterm").count()).toBe(1);
});

test("desktop/mobile resize preserves the mounted editor without storage writes", async ({ page }) => {
  let storageWrites = 0;
  await page.addInitScript((key) => {
    const setItem = Storage.prototype.setItem;
    Object.defineProperty(window, "__storageAudit", { value: { writes: 0 }, writable: false });
    Storage.prototype.setItem = function (name, value) { if (name === key) (window as any).__storageAudit.writes += 1; return setItem.call(this, name, value); };
  }, storageKey);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await waitForEditor(page);
  const input = page.locator("#terminal .xterm-helper-textarea");
  await input.focus();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.locator("#desktop-playground")).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 900 });
  await waitForEditor(page);
  await expect(page.locator("#terminal")).toContainText("Main Menu");
  storageWrites = await page.evaluate(() => (window as any).__storageAudit.writes);
  expect(storageWrites).toBe(0);
});

test("preview rows and installation code copy remain usable", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { (window as any).__copiedCommands = text; } } });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await waitForEditor(page);
  const preset = defaultLayout;
  for (const lines of [1, 2, 3]) {
    await page.evaluate(
      ({ key, value, count }) => localStorage.setItem(key, JSON.stringify({ ...value, lines: value.lines.slice(0, count) })),
      { key: storageKey, value: preset, count: lines }
    );
    await page.reload();
    await expect(page.locator("#chat-preview")).toBeVisible();
    await expect(page.locator("#playground-skeleton")).toBeHidden();
    const rowCount = await page.locator("#terminal .xterm-rows > div").count();
    expect(rowCount).toBeGreaterThanOrEqual(lines);
    const bounds = await page.locator("#terminal").boundingBox();
    const screenBounds = await page.locator("#terminal .xterm-screen").boundingBox();
    expect(screenBounds?.height).toBeLessThanOrEqual((bounds?.height ?? 0) + 2);
  }
  await page.locator("#copy-install").click();
  expect(await page.evaluate(() => (window as any).__copiedCommands)).toBe("npm install -g cxstatusline\ncxstatusline install");
  await expect(page.locator("#copy-install")).toHaveText("Copied");
  const checks = await page.evaluate(() => {
    const controls = [...document.querySelectorAll<HTMLElement>("button, input, textarea")];
    return { overflow: document.documentElement.scrollWidth <= window.innerWidth, undersizedControls: controls.filter((element) => { const box = element.getBoundingClientRect(); return box.width > 0 && (box.width < 28 || box.height < 28); }).length };
  });
  expect(checks.overflow).toBe(true);
  expect(checks.undersizedControls).toBeLessThanOrEqual(1);
});

test("xterm releases Tab focus", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await waitForEditor(page);

  await terminalKeys(page, ["Tab"]);
  await expect(page.locator("#features-title")).toBeFocused();
  await terminalKeys(page, ["Shift+Tab"]);
  await expect(page.locator("#download")).toBeFocused();
});

test("xterm saves, edits, and discards", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await waitForEditor(page);

  await terminalKeys(page, ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "Enter"]);
  await expect(page.locator("#terminal")).toContainText("Save the current configuration and exit?");
  await terminalKeys(page, ["Enter"]);
  await expect(page.locator("#chat-preview")).toBeVisible();
  const saved = await page.evaluate((key) => localStorage.getItem(key), storageKey);

  await page.locator("#edit").click();
  await waitForEditor(page);
  await terminalKeys(page, ["Enter", "d", "Enter", "Escape"]);
  await expect(page.locator("#terminal")).toContainText("Main Menu (unsaved changes)");
  await terminalKeys(page, ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "Enter"]);
  await expect(page.locator("#terminal")).toContainText("Discard unsaved changes and exit?");
  await terminalKeys(page, ["Enter"]);
  await expect(page.locator("#chat-preview")).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBe(saved);
});

test("desktop import button loads custom settings and updates preview", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator("#playground-skeleton")).toBeHidden();
  await expect(page.locator("#import")).toBeVisible();
  await expect(page.locator("#import")).toContainText("Import");

  const customLayout = {
    ...defaultLayout,
    lines: [[{ id: "custom-1", type: "git-branch", color: "magenta" }]],
  };

  const fileChooserPromise = page.waitForEvent("filechooser");
  await page.locator("#import").click();
  const fileChooser = await fileChooserPromise;
  await fileChooser.setFiles({
    name: "custom-settings.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(customLayout)),
  });

  await expect(page.locator("#status")).toContainText("Saved in this browser");
  const saved = await page.evaluate((key) => localStorage.getItem(key), storageKey);
  expect(saved).not.toBeNull();
  expect(JSON.parse(saved!)).toMatchObject({ lines: [[{ type: "git-branch" }]] });
});

test("the editor starts from what the documentation has changed in another tab or before the Back button", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.locator("#playground-skeleton")).toBeHidden();
  const downloaded = async () => {
    const [file] = await Promise.all([page.waitForEvent("download"), page.locator("#download").click()]);
    return JSON.parse(await (await import("node:fs/promises")).readFile((await file.path())!, "utf8"));
  };
  const docs = await context.newPage();
  await docs.goto("/docs/widgets/git/");
  const root = docs.locator(".ex", { has: docs.getByRole("group", { name: "Keys of Git Root Dir" }) });
  await root.scrollIntoViewIfNeeded();
  await expect(docs.locator("astro-island[ssr]", { has: root })).toHaveCount(0);
  await root.getByRole("button", { name: "Row 2" }).click();
  await expect(page.locator("#status")).toContainText("Saved in this browser");
  expect(JSON.stringify((await downloaded()).lines[1])).toContain("git-root-dir");

  // An open editor keeps what is not saved yet. What has changed meanwhile is there when it closes.
  await waitForEditor(page);
  await terminalKeys(page, ["Enter", "d", "Enter", "Escape"]);
  await expect(page.locator("#terminal")).toContainText("Main Menu (unsaved changes)");
  await page.evaluate((key) => {
    const settings = JSON.parse(localStorage.getItem(key)!);
    settings.lines = [[{ id: "1", type: "version" }], [], []];
    localStorage.setItem(key, JSON.stringify(settings));
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  }, storageKey);
  await page.waitForTimeout(200);
  await expect(page.locator("#terminal")).toContainText("Main Menu (unsaved changes)");
  await terminalKeys(page, [...Array<string>(8).fill("ArrowDown"), "Enter"]);
  await expect(page.locator("#terminal")).toContainText("Discard unsaved changes and exit?");
  await terminalKeys(page, ["Enter"]);
  await expect(page.locator("#chat-preview")).toBeVisible();
  expect((await downloaded()).lines).toEqual([[{ id: "1", type: "version" }], [], []]);
});

test("desktop edit mode stays completely contained within laptop viewports without scrolling", async ({ page }) => {
  // Test both a tight 1280x720 laptop screen and standard 1440x900
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await expect(page.locator("#playground-skeleton")).toBeHidden();
    await expect(page.locator("#edit")).toBeVisible();

    // Playwright otherwise scrolls the button into different positions while the intro animates.
    await page.locator("#edit").click({ scroll: "none" });
    await waitForEditor(page);
    await expect(page.locator("#terminal .xterm-helper-textarea")).toBeFocused();

    // Verify terminal-window has editing class
    await expect(page.locator(".terminal-window")).toHaveClass(/editing/);

    // Verify ASCII wordmark and lede are collapsed to save vertical space
    await expect(page.locator(".ascii-wordmark")).toBeHidden();
    await expect(page.locator(".lede.desktop-only")).toBeHidden();
    await expect(page.locator(".intro-actions.desktop-only")).toBeHidden();

    // Verify the terminal window bottom does NOT exceed viewport height
    const windowBounds = await page.locator(".terminal-window").boundingBox();
    expect(windowBounds).not.toBeNull();
    expect(windowBounds!.y + windowBounds!.height).toBeLessThanOrEqual(viewport.height);

    // Verify first screen section does not overflow viewport height and window did not scroll
    const firstScreenBounds = await page.locator(".first-screen").boundingBox();
    expect(firstScreenBounds).not.toBeNull();
    expect(firstScreenBounds!.height).toBeLessThanOrEqual(viewport.height);
    const windowScrollY = await page.evaluate(() => window.scrollY);
    expect(windowScrollY).toBe(0);

    // Verify footer bar with action buttons is fully visible
    await expect(page.locator(".playground-meta")).toBeVisible();
    const metaBounds = await page.locator(".playground-meta").boundingBox();
    expect(metaBounds).not.toBeNull();
    expect(metaBounds!.y + metaBounds!.height).toBeLessThanOrEqual(viewport.height);

    // Capture screenshot artifact for verification
    await page.screenshot({ path: `test-artifacts/edit-mode-viewport-${viewport.width}x${viewport.height}.png` });

    // Exit edit mode and verify full hero restores
    await terminalKeys(page, ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown", "Enter"]);
    await expect(page.locator("#terminal")).toContainText("Save the current configuration and exit?");
    await terminalKeys(page, ["Enter"]);
    await expect(page.locator("#chat-preview")).toBeVisible();
    await expect(page.locator(".terminal-window")).not.toHaveClass(/editing/);
    await expect(page.locator(".ascii-wordmark")).toBeVisible();
  }
});


test("the excerpt and install commands fit without clipping", async ({ page }) => {
  for (const width of [320, 375, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    if (width <= 768) {
      const excerpt = page.locator("#mobile-statusline-example");
      await expect(excerpt).toBeVisible();
      for (const text of ["Statusline excerpt", "Context: 25%", "git main", "+42,-10"]) {
        await expect(excerpt).toContainText(text);
      }
      await expect(page.locator("#edit")).toBeHidden();
    } else {
      await expect(page.getByRole("button", { name: "Edit layout" })).toHaveCount(1);
      await expect(page.locator(".intro #edit")).toBeVisible();
      const rows = page.locator(".xterm-rows");
      await expect(rows).toContainText("main");
      await expect(rows).not.toContainText("...");
    }
    const overflow = await page.locator("html, #mobile-statusline-example > div, #install pre, .widget-sample")
      .evaluateAll((items) => items.filter((item) => item.scrollWidth > item.clientWidth).map((item) => item.tagName));
    expect(overflow, `overflow at ${width}px`).toEqual([]);
  }
});

test("failed clipboard fallback preserves keyboard focus and allows retry", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => { throw new Error("denied"); } } });
    document.execCommand = () => false;
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/");
  const copy = page.locator("#copy-install");
  await copy.scrollIntoViewIfNeeded();
  // Before its script is there, the button does nothing.
  await expect(page.locator("astro-island[ssr]", { has: copy })).toHaveCount(0);
  await copy.press("Enter");
  const status = page.locator("#install").getByRole("status");
  await expect(status).toContainText("Could not copy");
  await expect(copy).toBeFocused();
  const commands = page.locator("#install pre");
  await expect(commands).toHaveCSS("user-select", "text");
  expect(await commands.innerText()).toBe("npm install -g cxstatusline\ncxstatusline install");
  await page.evaluate(() => { document.execCommand = () => true; });
  await copy.press("Enter");
  await expect(copy).toHaveText("Copied");
  await expect(copy).toBeFocused();
  await expect(status).toBeEmpty();
});

test("with edit in the address the editor is open, once, and a link leads back", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?edit#playground");
  await expect(page.locator("#terminal")).toContainText("Main Menu", { timeout: 15_000 });
  await expect(page.locator("#terminal .xterm-helper-textarea")).toBeFocused();
  await expect(page.locator("#terminal .xterm")).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#terminal .xterm-rows")).toContainText("Main Menu");
  const back = page.getByRole("link", { name: "Back to Your footer" });
  await expect(back).toHaveAttribute("href", "/docs/your-footer/");
  // Closed again, a resize does not open it.
  await terminalKeys(page, [...Array<string>(8).fill("ArrowDown"), "Enter"]);
  await expect(page.locator("#terminal")).toContainText("Exit without saving?");
  await terminalKeys(page, ["Enter"]);
  await expect(page.locator("#chat-preview")).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(300);
  await expect(page.locator("#chat-preview")).toBeVisible();
  // With nothing open there is nothing to ask.
  await back.click();
  await expect(page).toHaveURL(/\/docs\/your-footer\/$/);
});

test("the link back asks before it gives up what is not saved", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const asked: string[] = [];
  let answer = false;
  page.on("dialog", (dialog) => { asked.push(dialog.type() === "confirm" ? dialog.message() : dialog.type()); void (answer ? dialog.accept() : dialog.dismiss()); });
  await page.goto("/?edit#playground");
  await expect(page.locator("#terminal")).toContainText("Main Menu", { timeout: 15_000 });
  await expect(page.locator("#terminal")).not.toHaveAttribute("inert", "");
  await terminalKeys(page, ["Enter", "d", "Enter", "Escape"]);
  await expect(page.locator("#terminal")).toContainText("Main Menu (unsaved changes)");
  const beforeImport = await page.evaluate((key) => localStorage.getItem(key), storageKey);
  const picker = page.waitForEvent("filechooser");
  await page.locator("#import").click();
  await (await picker).setFiles({ name: "layout.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(DEFAULT_SETTINGS)) });
  await expect.poll(() => asked[0]).toContain("Discard unsaved changes");
  expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBe(beforeImport);
  const back = page.getByRole("link", { name: "Back to Your footer" });
  await back.click();
  await expect.poll(() => asked.length).toBe(2);
  expect(asked[1]).toBe("beforeunload");
  await expect(page).toHaveURL(/\?edit/);
  answer = true;
  await back.click();
  await expect(page).toHaveURL(/\/docs\/your-footer\/$/);
});

test("without edit the landing page is as it was, and an untouched editor is left without a question", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await expect(page.locator("#playground-skeleton")).toBeHidden();
  await expect(page.locator("#chat-preview")).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to Your footer" })).toHaveCount(0);
  page.on("dialog", () => { throw new Error("asked"); });
  await page.goto("/?edit#playground");
  await expect(page.locator("#terminal")).toContainText("Main Menu", { timeout: 15_000 });
  await page.getByRole("link", { name: "Back to Your footer" }).click();
  await expect(page).toHaveURL(/\/docs\/your-footer\/$/);
});

test("the link back asks also when a widget's text reads like the main menu", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript((key) => localStorage.setItem(key, JSON.stringify({ version: 3, lines: [[{ id: "1", type: "model" }, { id: "2", type: "separator" }, { id: "3", type: "custom-text", customText: "Main Menu" }, { id: "4", type: "custom-symbol" }]] })), storageKey);
  const asked: string[] = [];
  page.on("dialog", (dialog) => { asked.push(dialog.message()); void dialog.dismiss(); });
  await page.goto("/?edit#playground");
  await expect(page.locator("#terminal")).toContainText("Exit Without Saving", { timeout: 15_000 });
  await expect(page.locator("#terminal")).not.toHaveAttribute("inert", "");
  // Wait for each key to reach the visible rows. The accessibility live region can retain the previous menu.
  const rows = page.locator("#terminal .xterm-rows");
  const press = async (key: string, expected: string) => {
    await page.locator("#terminal .xterm-helper-textarea").press(key);
    await expect(rows).toContainText(expected);
  };
  // A label that has not been submitted yet must survive a cancelled navigation.
  await press("Enter", "▶ Line 1");
  await press("Enter", "▶ Model");
  await press("e", 'default: "Model: "');
  await press("x", "Model: x");
  const back = page.getByRole("link", { name: "Back to Your footer" });
  await back.click();
  await expect.poll(() => asked.length).toBe(1);
  // The symbol editor holds its own draft until Enter.
  await press("Escape", "▶ Model");
  await press("ArrowDown", "▶ Separator");
  await press("ArrowDown", "▶ Custom Text (Main Menu)");
  await press("ArrowDown", "▶ Custom Symbol");
  await press("e", "Enter custom symbol: (empty)");
  await press("a", "Enter custom symbol: a");
  await back.click();
  await expect.poll(() => asked.length).toBe(2);
  await press("Escape", "▶ Custom Symbol");
  await press("ArrowUp", "▶ Custom Text (Main Menu)");
  await press("ArrowUp", "▶ Separator");
  await press("ArrowUp", "▶ Model");
  await press("d", "▶ Separator");
  await expect(rows).toContainText("Custom Text (Main Menu)");
  await expect(rows).not.toContainText("Exit Without Saving");
  await page.getByRole("link", { name: "Back to Your footer" }).click();
  await expect.poll(() => asked.length).toBe(3);
});

test("an editor that opens by itself still says that the saved settings could not be read", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript((key) => localStorage.setItem(key, "{not json"), storageKey);
  await page.goto("/?edit#playground");
  await expect(page.locator("#terminal")).toContainText("Main Menu", { timeout: 15_000 });
  await expect(page.locator("#status")).toContainText("Saved browser settings could not be loaded; using the sample.");
});
