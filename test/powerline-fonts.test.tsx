import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpEnv } from "./helpers";
import { createTui } from "./tui-harness";
import { DEFAULT_SETTINGS } from "../src/types/Settings";
import { PowerlineSetup } from "../src/tui/components/PowerlineSetup";
import { installPowerlineFonts } from "../src/utils/powerline";

const { HOME, PATH, GIT_DIR, GIT_WORK_TREE } = process.env;
let home: string;
let log: string;

/** Stands in for git: writes down how it was called, and `script` decides what it does. */
function fakeGit(script: string): void {
  const bin = join(home, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "git"), `#!/bin/sh\necho "$*" >> "$HOME/git.log"\n${script}\n`);
  chmodSync(join(bin, "git"), 0o755);
  process.env.PATH = `${bin}:/usr/bin:/bin`;
}

/** Presses `i`, then Enter on Yes. */
async function install(shows: string): Promise<string> {
  const app = createTui(<PowerlineSetup settings={DEFAULT_SETTINGS} onUpdate={() => {}} onBack={() => {}} />);
  try {
    await app.shows("(i)");
    await app.write("i");
    await app.shows("https://github.com/powerline/fonts");
    expect(existsSync(log)).toBe(false);
    await app.write("\r");
    await app.shows(shows);
    const frame = app.lastFrame();
    await app.write("x");
    await app.shows("Powerline Setup");
    return frame;
  } finally {
    app.cleanup();
  }
}

/** The folder the fonts were downloaded to. */
const downloadedTo = (): string => /^-C (.+) init/.exec(readFileSync(log, "utf8"))![1]!;

beforeEach(() => {
  home = tmpEnv().root;
  log = join(home, "git.log");
  process.env.HOME = home;
});
afterEach(() => {
  Object.assign(process.env, { HOME, PATH });
  for (const [name, value] of Object.entries({ GIT_DIR, GIT_WORK_TREE })) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

test("installs the fonts of one fixed commit, and removes the download", async () => {
  fakeGit(`[ "$3" = checkout ] && echo 'touch "$HOME/fonts-installed"' > "$2/install.sh"; exit 0`);
  await install("Powerline fonts installed.");
  expect(readFileSync(log, "utf8")).toMatch(/ fetch .*https:\/\/github\.com\/powerline\/fonts\.git [0-9a-f]{40}\n/);
  expect(existsSync(join(home, "fonts-installed"))).toBe(true);
  expect(existsSync(dirname(downloadedTo()))).toBe(true);
  expect(existsSync(downloadedTo())).toBe(false);
});

// Git sets both for a hook; the download would then replace the files of the user's project.
test("never downloads into the repository it was started from", async () => {
  Object.assign(process.env, { GIT_DIR: join(home, "project/.git"), GIT_WORK_TREE: join(home, "project") });
  fakeGit(`[ -z "$GIT_DIR$GIT_WORK_TREE" ] || { echo "in the project" >&2; exit 1; }; echo : > "$2/install.sh"`);
  await install("Powerline fonts installed.");
});

test("a failed download says why, and leaves nothing", async () => {
  fakeGit(`[ "$3" = fetch ] && { printf '\\033[2Jno network' >&2; exit 1; }; exit 0`);
  expect(await install("Could not install the fonts")).toContain("no network");
  expect((await installPowerlineFonts()).message).not.toContain("\x1b");
  expect(existsSync(downloadedTo())).toBe(false);
});

test("says so when Git is missing", async () => {
  process.env.PATH = home;
  await install("needs Git");
});
