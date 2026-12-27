import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { DEFAULT_SETTINGS, type Settings } from "../../src/types/Settings";
import { App } from "../../src/tui/App";
import { tmpEnv } from "../helpers";
import { createTui, type TuiHarness } from "../tui-harness";

function open(lines: Settings["lines"]): TuiHarness {
  const { root } = tmpEnv();
  return createTui(<App initialSettings={{ ...DEFAULT_SETTINGS, lines }} settingsPath={join(root, "settings.json")} />);
}

async function enterLineOne(app: TuiHarness): Promise<void> {
  await app.write("\r");
  await app.write("\r");
  await app.shows("Edit Line 1");
}

describe("widget editor dispatch", () => {
  test("an existing widget's keybinds are listed and its width editor opens on w", async () => {
    const app = open([[{ id: "b", type: "git-branch" }]]);
    try {
      await enterLineOne(app);
      await app.shows("(w)idth");
      await app.shows("(g)lyph");
      await app.write("w");
      await app.shows("Enter max width");
      await app.write("12");
      await app.write("\r");
      await app.shows("Git Branch (max:12)");
    } finally {
      app.cleanup();
    }
  });

  test("escape cancels an editor without changing the item", async () => {
    const app = open([[{ id: "b", type: "git-branch", maxWidth: 7 }]]);
    try {
      await enterLineOne(app);
      await app.write("w");
      await app.write("99");
      await app.write("\x1b");
      await app.shows("Git Branch (max:7)");
    } finally {
      app.cleanup();
    }
  });

  test("custom-text is edited with e and previewed live", async () => {
    const app = open([[{ id: "t", type: "custom-text" }]]);
    try {
      await enterLineOne(app);
      await app.shows("Custom Text (Empty)");
      await app.write("e");
      await app.shows("Enter custom text");
      await app.write("[PROD]");
      await app.write("\r");
      await app.shows("Custom Text ([PROD])");
      await app.shows("[PROD]");
    } finally {
      app.cleanup();
    }
  });

  test("custom-text editor supports Ctrl+Left jump to start", async () => {
    const app = open([[{ id: "t", type: "custom-text" }]]);
    try {
      await enterLineOne(app);
      await app.write("e");
      await app.write("abc");
      await app.write("\x1b[1;5D");
      await app.write("X");
      await app.write("\r");
      await app.shows("Custom Text (Xabc)");
    } finally {
      app.cleanup();
    }
  });

  test("custom-symbol is edited with e", async () => {
    const app = open([[{ id: "s", type: "custom-symbol" }]]);
    try {
      await enterLineOne(app);
      await app.write("e");
      await app.shows("Enter custom symbol");
      await app.write("⚡");
      await app.write("\r");
      await app.shows("Custom Symbol (⚡)");
    } finally {
      app.cleanup();
    }
  });

  test("custom-command: p toggles preserve, e opens the command editor, preview never runs it", async () => {
    const app = open([[{ id: "c", type: "custom-command", commandPath: "date" }]]);
    try {
      await enterLineOne(app);
      await app.shows("Custom Command (date)");
      await app.shows("[cmd: date]");
      await app.write("p");
      await app.shows("(preserve)");
      await app.write("f");
      await app.shows("Enter refresh interval in ms");
      await app.shows("Output is shared by every session in the same directory");
      await app.write("5000");
      await app.write("\r");
      await app.shows("refresh: 5000ms");
      await app.write("f");
      await app.write("\x7f");
      await app.write("\x7f");
      await app.write("\x7f");
      await app.write("\x7f");
      await app.write("\r");
      expect(app.lastFrame()).not.toContain("refresh:");
      await app.write("e");
      await app.shows("Enter command:");
      await app.write("\x1b");
      await app.shows("Custom Command (date)");
    } finally {
      app.cleanup();
    }
  });

  test("git-branch hide states editor: h opens checklist, space toggles, enter saves, escape cancels", async () => {
    const app = open([[{ id: "b", type: "git-branch" }]]);
    try {
      await enterLineOne(app);
      await app.shows("(h)ide…");
      await app.write("h");
      await app.shows("when not in a git repo");
      await app.write(" ");
      await app.shows("[x] when not in a git repo");
      await app.write("\r");
      await app.shows("Git Branch (hide: no-git)");

      await app.write("h");
      await app.shows("[x] when not in a git repo");
      await app.write(" ");
      await app.shows("[ ] when not in a git repo");
      await app.write("\x1b");
      await app.shows("Git Branch (hide: no-git)");
    } finally {
      app.cleanup();
    }
  });
});
