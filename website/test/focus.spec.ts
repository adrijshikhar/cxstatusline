import { expect, test, type Locator, type Page } from "@playwright/test";

// One highlight for what has the keyboard's focus: the control itself shows it, and no ring goes around it.
test.use({ viewport: { width: 1440, height: 900 }, contextOptions: { reducedMotion: "reduce" } });

async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  // The dev server reloads its first page once, when it is started for the first time.
  if (process.env.PLAYWRIGHT_MODE === "dev") await page.waitForLoadState("networkidle");
  for (const box of await page.locator(".ex").all()) await box.scrollIntoViewIfNeeded();
  await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
  await page.evaluate(() => scrollTo(0, 0));
  // The looks are compared at once, so none of them may still be on its way.
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; }" });
}

/** What is wrong with the focused control, or nothing. `null` once the Tab key has been everywhere. */
const judge = (): { name: string; wrong: string[] } | null => {
  const control = document.activeElement as HTMLElement | null;
  if (!control || control === document.body || control.dataset.seen) return null;
  control.dataset.seen = "1";
  const name = `${control.tagName.toLowerCase()}.${[...control.classList].join(".")} "${(control.getAttribute("aria-label") ?? control.textContent ?? "").trim().slice(0, 30)}"`;
  // The terminal picture's own inputs draw their own cursor.
  if (control.matches("#demo-message, .xterm-helper-textarea")) return { name, wrong: [] };
  const box = control.closest<HTMLElement>(".kr, .st-search, .seg") ?? control.parentElement!;
  const around = [box, control.closest<HTMLElement>(".ex"), control.closest<HTMLElement>(".pagefind-ui__result-nested")].filter((e): e is HTMLElement => !!e);
  const clear = (color: string) => color === "transparent" || /^rgba\(.*, 0\)$/.test(color);
  const outline = (s: CSSStyleDeclaration) => s.outlineStyle === "none" || s.outlineWidth === "0px" || clear(s.outlineColor) ? "none" : `${s.outlineWidth} ${s.outlineStyle} ${s.outlineColor}`;
  // A ring is a shadow with nothing but a spread.
  const rings = (shadow: string) => shadow.split(/,(?![^(]*\))/).filter((one) => / 0px 0px 0px [1-9]/.test(one) && !one.includes("inset") && !/rgba\([^)]*, 0\)/.test(one)).join();
  const style = (e: Element, part?: string) => {
    const s = getComputedStyle(e, part);
    return [s.backgroundColor, s.backgroundImage, s.color, s.borderTopColor, s.borderBottomColor, s.boxShadow, s.textDecorationLine, s.filter, s.transform, s.opacity, s.top, s.clipPath, outline(s)].join("|");
  };
  const look = () => [control, ...control.querySelectorAll("*")].flatMap((e) => [style(e), style(e, "::before"), style(e, "::after")]).concat(control.matches(".kr-key") ? [] : around.map((e) => style(e))).join("\n");
  const shadows = () => [control, ...around].map((e) => rings(getComputedStyle(e).boxShadow)).join(";");
  const wrong: string[] = [];
  for (const e of [control, ...around]) if (outline(getComputedStyle(e)) !== "none") wrong.push(`outline ${outline(getComputedStyle(e))} on ${e === control ? "itself" : e.className}`);
  const [focused, ringed] = [look(), shadows()];
  control.blur();
  const [plain, before] = [look(), shadows()];
  control.focus({ preventScroll: true });
  if (ringed !== before) wrong.push(`ring ${ringed}`);
  if (focused === plain) wrong.push("looks as it did without the focus");
  return { name, wrong };
};

async function walk(page: Page): Promise<string[]> {
  const wrong = new Set<string>();
  for (let presses = 0; presses < 250; presses++) {
    await page.keyboard.press("Tab");
    const now = await page.evaluate(judge);
    if (!now) return [...wrong];
    for (const what of now.wrong) wrong.add(`${now.name}: ${what}`);
  }
  return [...wrong, "the Tab key never came to an end"];
}

for (const path of ["/docs/", "/docs/your-footer/", "/docs/widgets/git/", "/docs/widgets/", "/docs/editor/powerline/", "/"]) {
  test(`no ring, and the keyboard's place can be seen, on ${path}`, async ({ page }) => {
    await open(page, path);
    expect(await walk(page)).toEqual([]);
  });
}

test("the search dialog shows the focus the same way", async ({ page }) => {
  test.skip(process.env.PLAYWRIGHT_MODE === "dev", "The dev server has no search index.");
  await open(page, "/docs/");
  await page.locator("button[data-open-modal]").click();
  await page.keyboard.type("git");
  await expect(page.locator(".pagefind-ui__result-link").first()).toBeVisible();
  // The results come a few at a time, and the last of them brings the button for more.
  await expect(page.locator(".pagefind-ui__button")).toBeVisible();
  expect(await walk(page)).toEqual([]);
  // One highlight on a result: its box, and nothing behind its words.
  await page.locator(".pagefind-ui__result-link").first().focus();
  await expect(page.locator(".pagefind-ui__result-link").first()).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
});

test("a phone's controls show the focus the same way", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, "/docs/");
  expect(await walk(page)).toEqual([]);
});

test("a widget chosen with a click and given a key has one frame", async ({ page }) => {
  await open(page, "/docs/your-footer/");
  const chosen = page.locator('.st-piece[aria-label="Thinking Effort"]').first();
  await chosen.click();
  await page.keyboard.press("r");
  await expect(chosen).toBeFocused();
  const outlines = await chosen.evaluate((piece) => [piece, document.querySelector(".yf .kr"), piece].map((e, i) => {
    const s = getComputedStyle(e!, i === 2 ? "::after" : undefined);
    return s.outlineStyle === "none" || s.outlineColor === "rgba(0, 0, 0, 0)" ? "none" : "frame";
  }));
  expect(outlines).toEqual(["none", "none", "frame"]);
  // The keys work on the whole page, and the options need no frame for that, also when one of them has the focus.
  await page.locator(".yf .kr-key").first().focus();
  await expect(page.locator(".yf .kr")).toHaveCSS("outline-style", "none");
});

/** The look of the focused control, or of a part of it, differs from its look without the focus. */
const changes = (control: Locator, part: string, pseudo?: string) => control.evaluate((element, [part, pseudo]) => {
  const look = () => { const style = getComputedStyle(part ? element.querySelector(part)! : element, pseudo); return [style.boxShadow, style.outlineColor, style.outlineWidth].join(); };
  const focused = look();
  (element as HTMLElement).blur();
  const plain = look();
  (element as HTMLElement).focus();
  return focused !== plain;
}, [part, pseudo] as const);

test("a key whose field is open still shows the focus", async ({ page }) => {
  await open(page, "/docs/widgets/git/");
  const key = page.locator('.ex .kr-key[aria-expanded]').first();
  await key.click();
  await page.keyboard.press("Shift+Tab");
  await expect(key).toBeFocused();
  await expect(key).toHaveAttribute("aria-expanded", "true");
  expect(await changes(key, "kbd")).toBe(true);
});

test("the chosen widget of a theme still shows the focus", async ({ page }) => {
  await open(page, "/docs/your-footer/");
  await page.locator(".st-top").getByRole("combobox", { name: "Theme" }).click();
  await page.getByRole("option", { name: "Nord Aurora", exact: true }).click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
  const chosen = page.locator('.st-piece[aria-label="Thinking Effort"]').first();
  await chosen.click();
  await page.keyboard.press("r");
  await expect(chosen).toBeFocused();
  expect(await changes(chosen, "", "::after")).toBe(true);
});

test.describe("with motion", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });
  test("a button of the landing page fills when the Tab key reaches it", async ({ page }) => {
    await page.goto("/");
    const button = page.locator(".intro-actions.desktop-only .terminal-button").first();
    // The listeners come with the page's script.
    await expect(async () => {
      await button.evaluate((element) => (element as HTMLElement).blur());
      await page.locator("body").press("Shift");
      await button.focus();
      await expect(button).toHaveCSS("background-color", "rgb(125, 211, 252)", { timeout: 1000 });
    }).toPass();
  });
});

test("a field with a wrong value has one highlight, its border", async ({ page }) => {
  await open(page, "/docs/widgets/git/");
  await page.locator('.ex .kr-key[aria-expanded]').first().click();
  const field = page.locator(".ex .kr-field input").first();
  await expect(field).toBeFocused();
  await field.evaluate((input) => input.setAttribute("aria-invalid", "true"));
  await expect(field).toHaveCSS("outline-color", "rgba(0, 0, 0, 0)");
});

for (const name of ["Default", "One row"]) {
  test(`the segment "${name}" shows the focus with its own inner edge, not with another fill`, async ({ page }) => {
    await open(page, "/docs/your-footer/");
    const segment = page.locator(".st-top .seg").getByRole("button", { name, exact: true });
    const look = () => segment.evaluate((button) => [getComputedStyle(button).backgroundColor, getComputedStyle(button).boxShadow]);
    const [fill, edge] = await look();
    expect(edge).toBe("none");
    await page.keyboard.press("Shift");
    await segment.focus();
    await expect(segment).toHaveCSS("box-shadow", "rgb(125, 211, 252) 0px 0px 0px 1px inset");
    expect((await look())[0]).toBe(fill);
  });
}

test("a focused link of the sidebar can be read on its tint", async ({ page }) => {
  await open(page, "/docs/");
  const link = page.locator(".side-group a:not([aria-current])").first();
  await page.keyboard.press("Shift");
  await link.focus();
  await expect(link).toHaveCSS("color", "rgb(240, 246, 252)");
});
