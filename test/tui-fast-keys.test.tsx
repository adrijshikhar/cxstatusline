/** Keys that arrive before the row editor has drawn what the one before did. */
import { expect, test } from "bun:test";
import { useState } from "react";
import { ItemsEditor } from "../src/tui/components/ItemsEditor";
import { DEFAULT_SETTINGS } from "../src/types/Settings";
import type { WidgetItem } from "../src/types/Widget";
import { createTui, type TuiHarness } from "./tui-harness";

const DOWN = "\x1b[B";
const RIGHT = "\x1b[C";
const text = (customText: string): WidgetItem => ({ id: customText, type: "custom-text", customText });

async function row(start: WidgetItem[], use: (app: TuiHarness, fast: (...keys: string[]) => Promise<unknown>) => Promise<void>): Promise<WidgetItem[]> {
  let widgets = start;
  function Row() {
    const [items, setItems] = useState(start);
    return <ItemsEditor widgets={items} onUpdate={(next) => { widgets = next; setItems(next); }} onBack={() => {}} lineNumber={1} settings={DEFAULT_SETTINGS} />;
  }
  const app = createTui(<Row />);
  try {
    await app.shows("Edit Line 1");
    await use(app, (...keys) => Promise.all(keys.map((key) => app.write(key))));
  } finally {
    app.cleanup();
  }
  return widgets;
}

test("Enter and an arrow move the widget", async () => {
  expect(await row([text("one"), text("two"), text("three")], async (app, fast) => {
    await fast("\r", DOWN);
    await app.shows("[MOVE MODE]");
  })).toEqual([text("two"), text("one"), text("three")]);
});

test("an arrow after e does not change which widget is edited", async () => {
  expect(await row([text("one"), text("two")], async (app, fast) => {
    await fast("e", DOWN);
    await app.shows("Enter custom text:");
    await app.write("!");
    await app.write("\r");
    await app.shows("Custom Text (one!)");
  })).toEqual([{ ...text("one"), customText: "one!" }, text("two")]);
});

test("an arrow and → change the widget the arrow chose", async () => {
  const after = await row([{ id: "a", type: "model" }, { id: "b", type: "session-name" }], async (app, fast) => {
    await fast(DOWN, RIGHT);
    await app.shows("Change Widget");
    await app.write("\r");
    await fast(DOWN, "\r");
    await app.shows("Edit Line 1");
  });
  expect(after.map(({ id, type }) => [id, type])).toEqual([["a", "model"], ["b", "claude-session-id"]]);
});

test("a key after Escape changes nothing any more", async () => {
  expect(await row([text("one"), text("two")], async (_, fast) => { await fast("\x1b", "d"); })).toEqual([text("one"), text("two")]);
});

test("a key after the choice of a widget does not open the list again", async () => {
  await row([text("one")], async (app, fast) => {
    await app.write("a");
    await app.shows("[ADD WIDGET]");
    await app.write("\r");
    await fast("\r", DOWN);
    await app.shows("Edit Line 1");
    await Bun.sleep(100);
    expect(app.lastFrame()).not.toContain("[ADD WIDGET]");
  });
});
