# Architecture & Technical Deep Dive

`cxstatusline` shows a customizable footer in the [OpenAI Codex CLI](https://github.com/openai/codex). It uses Codex's own status line feature, so Codex stays as you installed it.

This document describes how the footer is produced, how it is installed, and how it is removed. For install and daily use see the [README](README.md).

---

## 1. How the footer reaches Codex

Codex 0.178.0 and later let a tool supply the footer through an MCP server, called a "status line provider". cxstatusline is such a server, written in TypeScript. Codex starts it from your installed package and talks to it over stdio.

```
┌────────────────────────────────────────────────────────┐
│                    OpenAI Codex CLI                    │
└─────────────┬────────────────────────────▲─────────────┘
              │ session snapshot           │ rows to draw
              ▼                            │
┌────────────────────────────────────────────────────────┐
│           cxstatusline provider (Node/TS)              │
│                                                        │
│  snapshot adapter  -> payload v1                       │
│  background facts  -> Git, PR, custom commands, width  │
│  renderer          -> ANSI rows                        │
│  tree converter    -> Codex's UI elements              │
└────────────────────────────────────────────────────────┘
```

Codex reads the footer about once a second. The model never sees cxstatusline, and it adds nothing to the conversation.

---

## 2. From snapshot to footer

1. **Snapshot adapter**: turns Codex's session details (model, context, tokens, rate limits, working directory and more) into the [payload](docs/payload.md). A value Codex does not send stays missing.
2. **Background facts**: Git, the pull request (your own `gh`), custom commands and the terminal width are looked up in the background. A footer read uses what is already known and never waits, so a slow command cannot stop the footer. See [how often custom commands run](https://cxstatusline.adrijshikhar.dev/docs/widgets/custom/#how-often-it-runs) and [terminal width](https://cxstatusline.adrijshikhar.dev/docs/editor/terminal-width/).
3. **Renderer**: the same one the editor preview and `cxstatusline render` use. It reads `~/.config/cxstatusline/settings.json` and applies widgets, themes, colors and Powerline symbols. An invalid settings file does not replace the last good settings.
4. **Tree converter**: Codex does not take ANSI text, so each row is converted into its UI elements. Codex limits how large a footer can be; a footer over the limit is sent as plain text. Dim text becomes a muted colour, and long gradients may have fewer steps.

---

## 3. Install

`cxstatusline install`:

1. Checks that cxstatusline is installed permanently, not run from `npx`.
2. Copies the files it is about to change to a dated backup folder, right before the first change.
3. If a patched Codex from cxstatusline 0.26 or earlier is present, puts your own Codex back by running `npx cxstatusline@0.26.0 revert`. If your own Codex is older than 0.178.0, it asks about updating it before this step, and changes nothing on a no; the update itself runs afterwards.
4. Finds your Codex and checks that it is 0.178.0 or later, offering to update an older one.
5. Registers cxstatusline with Codex and selects it as the footer, through Codex itself. If another footer tool is selected, it asks first (`-y` answers yes).
6. Checks with Codex that the footer is set up, and undoes the change if it is not.

Then start a new Codex conversation. Conversations that Codex's background server had already loaded need that server stopped once (`codex app-server daemon stop`).

### Files

| File | Contents |
|---|---|
| `~/.config/cxstatusline/settings.json` (or under `XDG_CONFIG_HOME`) | Your layout, shared with the editor |
| `~/.local/state/cxstatusline/native-<id>.json` | What was selected before, one file for each Codex home |
| `~/.local/state/cxstatusline/backup/<date and time>/` | Your files from before `install` or `revert` changed them |
| Codex's `config.toml` | `mcp_servers.cxstatusline` and `tui.status_line_provider`, written by Codex |

---

## 4. Revert

```sh
cxstatusline revert
```

Removes the footer, puts back what was selected before, and keeps your settings. It also cleans up a patched setup from 0.26 or earlier. Run it before uninstalling the package.

`cxstatusline doctor` checks the setup and changes nothing.

---

## 5. Network and limits

Network use is described in [How it Works](README.md#-how-it-works) and [SECURITY.md](SECURITY.md). Limits are listed under [Known Limits](README.md#%EF%B8%8F-known-limits) and [Troubleshooting](README.md#-troubleshooting).
