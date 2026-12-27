import { expect, test } from "bun:test";
import { useState } from "react";
import { List } from "../src/tui/components/List";
import { createTui } from "./tui-harness";

const ITEMS = ["one", "two", "three", "four"].map((label) => ({ label, value: label }));
const DOWN = "\x1b[B";

/** A menu that keeps the selection too, as Powerline Setup and Edit Lines do. */
function Menu({ onChange, items = ITEMS }: { onChange?: (index: number) => void; items?: typeof ITEMS }) {
  const [selected, setSelected] = useState(0);
  return <List items={items} initialSelection={selected} onSelect={() => setSelected(3)} onSelectionChange={(_, index) => { onChange?.(index); setSelected(index); }} />;
}

test("no key is lost, however fast they come", async () => {
  const changes: number[] = [];
  const app = createTui(<Menu onChange={(index) => changes.push(index)} />);
  try {
    await app.shows("▶  one");
    await Promise.all([app.write(DOWN), app.write(DOWN), app.write(DOWN)]);
    await app.shows("▶  four");
    await Bun.sleep(100);
    await app.shows("▶  four");
    expect(changes).toEqual([1, 2, 3]);
  } finally {
    app.cleanup();
  }
});

test("a selection from outside is taken over", async () => {
  const app = createTui(<Menu />);
  try {
    await app.shows("▶  one");
    await app.write("\r");
    await app.shows("▶  four");
    await app.write(DOWN);
    await app.shows("▶  one");
  } finally {
    app.cleanup();
  }
});

test("a shorter list keeps a row selected", async () => {
  function Shrinking() {
    const [short, setShort] = useState(false);
    return <List items={short ? ITEMS.slice(0, 2) : ITEMS} initialSelection={3} onSelect={() => setShort(true)} />;
  }
  const app = createTui(<Shrinking />);
  try {
    await app.shows("▶  four");
    await app.write("\r");
    await app.shows("▶  two");
  } finally {
    app.cleanup();
  }
});
