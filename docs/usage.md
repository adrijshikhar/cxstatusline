# Usage guide

Reference for configuring cxstatusline: every widget you can place on the statusline, and the full
behaviour of the custom widgets. For install and a quick tour see the [README](../README.md); for how
the footer reaches Codex see the [Architecture & Technical Deep Dive](../wiki.md).

Configure everything interactively by running `cxstatusline` with no arguments. Settings live at
`~/.config/cxstatusline/settings.json` (or your XDG config location).

## Widget catalog

34 widgets across one to three rows, plus two layout separators. Type IDs match ccstatusline's, so a ccstatusline preset imports
without translation; widgets it has that Codex cannot support are reported and skipped on import.
### Core

| Type | Name | Shows |
|---|---|---|
| `model` | Model | Displays the current Codex model name |
| `thinking-effort` | Thinking Effort | Displays the current thinking effort level |
| `claude-session-id` | Codex Session ID | Shows the current Codex session ID |
| `version` | Version | Shows Codex CLI version number |
| `sandbox-status` | Sandbox Status | Shows whether Codex sandbox mode is enabled |

### Git

| Type | Name | Shows |
|---|---|---|
| `git-branch` | Git Branch | Shows the current git branch name |
| `git-changes` | Git Changes | Shows git changes count (+insertions, -deletions) |
| `git-review` | Git PR/MR | Shows the open pull request's number, found with your `gh` |
| `git-root-dir` | Git Root Dir | Shows the git repository root directory name |

### Context

| Type | Name | Shows |
|---|---|---|
| `context-bar` | Context Bar | Shows context usage as a progress bar |
| `context-length` | Context Length | Shows the current context window size in tokens |
| `context-window` | Context Window | Shows the total context window size for the current model |
| `context-percentage` | Context % | Shows percentage of context window used or remaining |
| `context-percentage-usable` | Context % (usable) | Shows percentage of usable context window used or remaining |

### Tokens

| Type | Name | Shows |
|---|---|---|
| `tokens-input` | Tokens Input | Shows input token count for the current session |
| `tokens-output` | Tokens Output | Shows output token count for the current session |
| `tokens-cached` | Tokens Cached | Shows cached token count for the current session |
| `tokens-total` | Tokens Total | Shows total token count for the current session |

### Cache

| Type | Name | Shows |
|---|---|---|
| `cache-hit-rate` | Cache Hit Rate | Shows prompt cache hit rate (cache reads vs cache writes) |

### Token Speed

| Type | Name | Shows |
|---|---|---|
| `input-speed` | Input Speed | Shows session-average input token speed (tokens/sec). |
| `output-speed` | Output Speed | Shows session-average output token speed (tokens/sec). |
| `total-speed` | Total Speed | Shows total session-average token speed (tokens/sec). |

### Usage

| Type | Name | Shows |
|---|---|---|
| `five-hour-usage` | 5h Usage | Shows 5-hour API usage percentage |
| `five-hour-reset-timer` | 5h Reset Timer | Shows time remaining until 5-hour usage reset |
| `weekly-usage` | Weekly Usage | Shows weekly API usage percentage |
| `weekly-reset-timer` | Weekly Reset Timer | Shows time remaining until weekly usage reset |

### Session

| Type | Name | Shows |
|---|---|---|
| `session-clock` | Session Clock | Shows elapsed time since the footer first saw the conversation |
| `session-name` | Session Name | Shows the current Codex thread title |

### Environment

| Type | Name | Shows |
|---|---|---|
| `current-working-dir` | Current Working Dir | Shows the current working directory |
| `terminal-width` | Terminal Width | Shows current terminal width in columns |
| `free-memory` | Memory Usage | Shows system memory usage (used/total) |

### Custom

| Type | Name | Shows |
|---|---|---|
| `custom-text` | Custom Text | Displays user-defined custom text |
| `custom-symbol` | Custom Symbol | Displays a custom symbol or emoji (single character) |
| `custom-command` | Custom Command | Executes a custom shell command and displays output |

### Layout

| Type | Name | Shows |
|---|---|---|
| `separator` | Separator | Layout separator |
| `flex-separator` | Flex Separator | Layout separator |

Two naming notes: `claude-session-id` keeps its upstream ID so presets import unchanged, but it shows
the **Codex** session ID. `separator` and `flex-separator` are layout, not data — a flex separator
expands to push the widgets on either side apart.

Every widget supports foreground and background colour, bold and dim. Most support a raw-value mode
that drops the label, and several carry their own options, reachable as single-key shortcuts while the
widget is selected in the configurator.

Git and pull request values are looked up in the background. Until the first answer arrives the widget
is hidden, and a change shows up a few seconds later. The Git PR/MR widget needs the GitHub CLI (`gh`);
without it, or without an open pull request, it stays hidden. Git Changes needs Git 2.26 or later.
Sandbox Status is hidden with a custom permission profile.

## Custom widgets

Three widgets show your own content, with the same settings fields as ccstatusline so presets import
unchanged:

| Widget | Field | Shows |
|---|---|---|
| Custom Text | `customText` | A fixed label such as `[PROD]` |
| Custom Symbol | `customSymbol` | One glyph or emoji such as `⚡` |
| Custom Command | `commandPath` | The first line a shell command prints |

## Custom Command execution

Custom Command runs `commandPath` with `/bin/sh -c` in the session's working
directory. It receives the [status payload](payload.md) as JSON on stdin. In the footer,
`terminal_width` is in it only when the layout needs the width.

Only the first non-empty line is shown; stderr is discarded. Set `preserveColors` (key `p`) to keep
the command's own colour codes; other escape sequences and control characters are always removed.
Configured background colours apply with or without it and survive resets within the command
output. `maxWidth` (key `w`) truncates with an ellipsis. The TUI preview never runs commands. Imported
presets list their commands before you confirm.

### How often commands run

Commands run in the background, so a slow one never blocks the footer. The footer shows the last
result. Before the first one arrives, the widget shows `[Loading]`.

| Widget setting | When the command runs again |
|---|---|
| no `refreshMs` | When Codex's session details have changed, at most once a second. Otherwise at most once a minute. |
| `refreshMs` (key `f`) | At that interval. Values below 1000 are raised to 1000. |

A command starts only when the footer is read and its result is due. A new run does not start while
the previous one is still going.

Each run has **10 seconds**, and commands do not share a time budget. A command that runs longer is
stopped, along with the processes it started, and shows `[Timeout]`. A failing one shows `[Exit: N]`
or `[Cmd not found]`.

### `cxstatusline render`

`render` is for scripts. It prints the footer once, so commands without `refreshMs` run while it
waits: 300 ms each, 600 ms for all of them together, then `[Budget]`. With `render`, commands with
`refreshMs` run in the background and are cached under
`~/.cache/cxstatusline/commands/` (or `$XDG_CACHE_HOME/cxstatusline/commands/`).

## Environment variables

Codex passes on only a few environment variables, such as `HOME` and `PATH`, to the footer and so to
your custom commands. To pass more, add their names to the `env_vars` list that `cxstatusline install`
wrote in Codex's `config.toml`. Edit that line; do not add a second `[mcp_servers.cxstatusline]`
table. For example, to add `KUBECONFIG`:

```toml
[mcp_servers.cxstatusline]
# leave the other lines as they are
env_vars = ["GH_TOKEN", "GITHUB_TOKEN", "GH_CONFIG_DIR", "COLORTERM", "KUBECONFIG"]
```

Then start a new Codex conversation. Running `install` again keeps the names you added.

`cxstatusline install` records `XDG_CONFIG_HOME`, `XDG_CACHE_HOME`, `CODEX_HOME` and any
`CXSTATUSLINE_*` variables that are set when you run it, so the footer reads the same settings as the
editor. Run `install` again after you change one. `GH_TOKEN`, `GITHUB_TOKEN`, `GH_CONFIG_DIR` and
`COLORTERM` are passed on by name; their values are never written.

## Terminal width

In the editor, **Terminal Width** sets how much of the row the footer uses: all of it (`full`, the
default), all but 40 columns (`full-minus-40`), or all but 40 columns once a share of the context is
used that you choose (`full-until-compact`). With the Terminal Width widget in the layout, `full` cuts
long rows 6 columns early.

Codex does not tell the footer how wide it is. cxstatusline looks it up only when the layout needs it:
it has the Terminal Width widget, or uses `full-until-compact` or `full-minus-40`. It finds your own
`codex` process working in the same folder and reads that terminal's size.

- The width is too large while a Codex side panel is open.
- With two windows in the same folder, the narrower width is used.
- If no terminal is found, the width is unknown.

With other layouts, Codex itself shortens items with `…` in a narrow window.
