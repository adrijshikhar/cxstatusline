# Live tests in stock Codex

These run a stock Codex CLI in a pseudo-terminal and read its screen. They are not part of
`bun test ./test ./src`: they download Codex once per version and start real processes.

```sh
bun run test:live:harness                 # proves the harness itself, in 0.178.0 and 0.180.0
CODEX_VERSION=0.180.0 bun run test:live   # builds and tests the native footer (default version is `latest`)
bun run test:move-over                    # a published 0.26.0 patched install, moved to stock Codex
bun run test:live:config                  # what install and revert do to config.toml, over many layouts
```

The full suite needs macOS or Linux, Bun, Node, npm, Git, Rust, Cargo and `ps`. Nothing reads or writes your own home, and
the `codex` on your `PATH` is never run. The model is a mock server on `127.0.0.1`.

## Footer cases (`footer.live.ts`)

The harness registers the native provider through a test relay in the disposable home.
`fixtures/relay.cjs` copies its answers, so a case holds the screen against
the tree Codex was given (`footer-screen.ts`): each row on one line under the composer, cut with an
ellipsis only when wider than the terminal, and every cell of the other rows in the tree's colours.
Three cases run at once. The terminal width cases depend on the real `ps` and `lsof`.

## Moving over (`move-over.live.ts`)

macOS arm64 only. The first run installs `cxstatusline@0.26.0` from npm and lets its own `install`
download the patched Codex (174 MB) from GitHub. The result, a patched machine, stays in
`<system temporary folder>/cxstatusline-stock-codex/move-over` and every case works on a copy
(`patched-machine.ts`); delete that folder to do it again. One case runs the real `codex update` of a
standalone Codex 0.154.0, which downloads the newest Codex each time.

## Harness (`harness.ts`)

`stockCodex` is in `stock.ts`, `createHome` in `home.ts`, the mock model in `mock-model.ts` and
the reading of cell colours in `screen.ts`; `harness.ts` exports what callers need of them.

### `stockCodex(version?): Promise<string>`

The path of a stock Codex. `version` is a number such as `0.180.0`, or `latest`. It is installed
once into `<system temporary folder>/cxstatusline-stock-codex/<version>`; delete that folder if an
install there is damaged. Omitting the argument uses `CODEX_VERSION`, which defaults to `latest`.
Only `bun run test:live:harness` accepts `CODEX_BIN` as an absolute path to an existing test binary.
The footer, migration, configuration and parity suites ignore that variable.
`isUnderTest(codex)` tells whether a command line is that Codex's.

### `createHome({ short? }): Home`

A throwaway home with `HOME`, `CODEX_HOME`, `XDG_*` and `TMPDIR` inside it, and a project that is
a Git repository with one commit on `main`.

| Field | What it is |
|---|---|
| `root` | The home folder |
| `codexHome` | `root/.codex` |
| `project` | Where Codex runs; the run's configuration trusts it |
| `env` | What programs in this home get. Only `PATH` comes from the caller |
| `remove()` | Deletes the home |

`short: true` puts the home under `/tmp`. The background server needs it: its socket path must stay
under 104 bytes, which the macOS temporary folder already exceeds.

### `runCodex(options: RunOptions): Promise<RunResult>`

| Option | Default | |
|---|---|---|
| `codex` | required | From `stockCodex` |
| `columns`, `rows` | required | Terminal size |
| `steps` | required | See below |
| `home` | made and removed by the run | Pass one to keep it, for example to resume a conversation |
| `args` | none | Codex arguments, such as `["resume", "--last"]` |
| `keepConfig` | `false` | Leaves the home's `config.toml` as it is, made with `codexConfig`; the mock's address is passed with `-c` |
| `config` | none | TOML added to `config.toml` |
| `env` | none | Added to the home's environment. `HOME`, `CODEX_HOME` and `XDG_*` are refused |
| `daemon` | `false` | Without it Codex gets `--no-daemon` |

`config` is placed between the harness's top-level keys and its tables, so it may start with keys of
its own and continue with tables. Write feature flags as dotted keys (`features.x = true`): a
`[features]` table would clash with the harness's `features.plugins = false`. An MCP server sees a
variable from `env` only when its `env_vars` names it.

A step is one of:

| Step | |
|---|---|
| `{ waitFor: text, timeoutMs? }` | Until the screen contains `text` (20 s by default) |
| `{ waitGone: text, timeoutMs? }` | Until it does not |
| `{ send: keys }` | Types `keys`. Enter is `"\r"`; pause before it, or it is read as part of a paste |
| `{ waitUntil: (screen) => boolean, label, timeoutMs? }` | Until it returns true |
| `{ pause: ms }` | Sleeps |
| `{ run: () => unknown }` | Does something outside Codex, such as an edit in the project, and awaits it |
| `{ shot: name }` | Saves the screen as `shots[name]` |

The first wait that is not met ends the run.

| Result | |
|---|---|
| `root` | The home the run used |
| `ok`, `failed` | Whether every step was met, and if not, which one and why |
| `screen`, `shots` | The visible rows as text, at the end and at each `shot` |
| `view` | The final screen with each cell's colours |
| `requests` | Every request the mock server got: `{ path, body, title }` |
| `waits` | `{ step, ms }` for each wait that was met |
| `processes` | Command lines of what was running when the steps ended |
| `leftovers` | What survived cleanup. Expect `[]` |

### The mock model

The n-th turn is answered `Mock reply n.`. After the first message Codex also asks for a session
title; that request has `title: true`, gets `Mock title`, and does not count as a turn. Every answer
carries rate limit headers.

### Several runs at once

Each run has its own mock server and, unless you pass one, its own home, so runs do not interfere.
Do not run two at once in one home: they would share its configuration and background server.

### Cleanup

`processes.ts` chooses what to stop. After the steps the run stops the background server (when
`daemon` is on), ends Codex, and kills what still names the home in its command line, with its
descendants and the process groups it leads. The last part is needed because
`codex app-server daemon stop` leaves the updater running. A provider can be given `home.root` as an
argument so that it is found even after its parent has gone. A process is only signalled while it is
certainly the run's: never the test runner's group, and never a pid that has since been handed to
another process. A failing `ps` fails the run.

`leftovers` is weaker after Codex itself has crashed. What it started has then lost its parent, and
is found only by naming the home or by having been listed before; anything else, such as a provider
without the home in its arguments, survives without appearing in `leftovers`.

A test run that is itself killed cleans up nothing.

## The daily check

`.github/workflows/native-footer.yml` runs `CODEX_VERSION=<version> bun run test:live` every day at
04:30 UTC, on `ubuntu-latest` and `macos-15`, in the newest Codex and in 0.178.0. The newest version
is resolved once, so both systems test the same one. It downloads Codex from npm and builds the native provider.

When a scheduled run's check fails, `scripts/native-footer-issue.ts` opens the issue `Native footer
fails in Codex <version>`; when the run fails and no leg failed the check, such as when npm or
`bun run build` fails, it opens `Native footer check could not run`. An issue that is open gets a
comment once it has not been updated for 6 days. The issue holds the run's link and what failed; the
logs stay in the run. A run started by hand writes one only when `open_issue` is set.

GitHub turns schedules off in a public repository after 60 days without activity.
