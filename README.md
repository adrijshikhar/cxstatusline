<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/banner-dark.png">
  <img alt="cxstatusline - Customizable statusline & status bar for OpenAI Codex CLI" src="docs/banner-light.png" width="720">
</picture>

# cxstatusline

**⚡ Your Codex session, at a glance.**

*Model, context, Git, usage, and reset timers. Your terminal, your layout.*

[![CI](https://github.com/adrijshikhar/cxstatusline/actions/workflows/ci.yml/badge.svg)](https://github.com/adrijshikhar/cxstatusline/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/cxstatusline.svg)](https://www.npmjs.com/package/cxstatusline)
[![Website](https://img.shields.io/badge/website-cxstatusline.adrijshikhar.dev-blue)](https://cxstatusline.adrijshikhar.dev)
[![Playground](https://img.shields.io/badge/playground-online-purple)](https://cxstatusline.adrijshikhar.dev/#playground)
[![Discussions](https://img.shields.io/github/discussions/adrijshikhar/cxstatusline)](https://github.com/adrijshikhar/cxstatusline/discussions)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Node.js 22+](https://img.shields.io/badge/node-%E2%89%A522-green)](https://nodejs.org/)

A customizable footer for [OpenAI's Codex CLI](https://github.com/openai/codex), shown through Codex's own status line feature. Codex stays as you installed it.

```sh
npm install -g cxstatusline
cxstatusline install
```

Then start a new Codex conversation. You need Codex 0.178.0 or later and Node.js 22+ for the npm command. See [supported platforms](#-requirements). Using 0.26 or earlier? See [Coming from 0.26 or earlier](#-coming-from-026-or-earlier).

![cxstatusline interactive terminal configuration TUI - customize widgets, colors, and powerline themes](docs/demo.gif)

</div>

## ✨ Features

**cxstatusline** is a configurable statusline & status bar for the OpenAI Codex CLI, with one to three rows.

- **⚡ Live Codex Telemetry**: Monitor active model, reasoning effort, context token window (`k/200k`), session duration, and rate limit reset countdowns. The footer refreshes about once a second.
- **🌿 Git Status & Branch**: See the current branch and unstaged/staged change counters (`+42, -10`) under your Codex prompt.
- **🎨 Powerline Themes & ANSI Colors**: Choose from 10 Powerline themes, built-in separators (triangle, round, lower triangle, diagonal) and 16/256/TrueColor palettes, or design custom rows.
- **🖥️ Interactive Terminal TUI**: Configure your layout visually inside your terminal (`cxstatusline`) or in the web playground.
- **🧩 34 Built-in Widgets**: From token speed to session clocks, working directory, and custom shell command outputs.

*Note: cxstatusline is an independent open-source project and is not affiliated with or endorsed by OpenAI.*

## 🌐 Interactive Web Playground

Try out themes, arrange widgets, and preview your custom OpenAI Codex statusline directly in your browser without installing anything:
👉 **[cxstatusline.adrijshikhar.dev](https://cxstatusline.adrijshikhar.dev)**

<details>
<summary>See the footer inside Codex</summary>

![cxstatusline footer status bar inside OpenAI Codex CLI terminal session](docs/statusline.png)

</details>

## 📋 Requirements

- **Codex CLI 0.178.0 or later**, already installed.
- **macOS or Linux** on x64 or ARM64, or **Windows** on x64.
- **Node.js 22 or later** for the npm launcher. Codex starts the native footer directly.

## 🚀 Quick Start

```sh
npm install -g cxstatusline
cxstatusline install
```

Then start a new Codex conversation. You do not need to open `/statusline`.

- `cxstatusline install` registers the footer with Codex and selects it. If another footer tool is selected, it asks first. Pass `-y` to answer yes.
- `install` verifies a versioned copy of the native executable under `$XDG_DATA_HOME/cxstatusline/bin/`. The default data directory is `~/.local/share` on macOS and Linux and `%LOCALAPPDATA%` on Windows.
- Before their first change, `install` and `revert` copy Codex's `config.toml` and `hooks.json` and your `settings.json` to a dated folder under `~/.local/state/cxstatusline/backup/`, and say where. Nothing is restored or deleted from there for you.
- Codex homes are separate: with several (`CODEX_HOME`), run `cxstatusline install` once in each.
- `cxstatusline import` takes over a footer you arranged [in the browser](https://cxstatusline.adrijshikhar.dev/docs/your-footer/). It shows it and asks first, and `cxstatusline import --undo` goes back.
- `cxstatusline doctor` checks the setup and changes nothing.

## 🎛️ Configure

```sh
cxstatusline
```

Running `cxstatusline` opens the interactive configurator TUI right in your terminal. Select widgets, change colors and Powerline symbols, preview changes live, and press `Ctrl+S` to save. Powerline symbols need a font that has them: on the Powerline screen, `i` installs a set. Settings are stored at `~/.config/cxstatusline/settings.json`.

For automated scripting, `cxstatusline render` reads a [JSON payload](docs/payload.md) on stdin and prints ANSI strings without launching the TUI.

## 🧩 Widgets Catalog

Includes 34 widgets across several categories:
- **Telemetry & Models**: Active model, reasoning effort, context token progress, token speed (input/output/total).
- **Git & Workspace**: Branch, staged and unstaged change counts, pull request number, repository root, current working directory.
- **Session & Limits**: 5-hour & weekly usage quotas, reset countdown timers, session clock and session name.
- **Custom Widgets**: Show your own static text, custom glyphs, or run your own shell commands in the background.

👉 The **[documentation](https://cxstatusline.adrijshikhar.dev/docs/)** shows [every widget](https://cxstatusline.adrijshikhar.dev/docs/widgets/) with its options to try out, all [Powerline themes](https://cxstatusline.adrijshikhar.dev/docs/editor/powerline/), the editor's keys and `settings.json`. You can [arrange your footer there](https://cxstatusline.adrijshikhar.dev/docs/your-footer/) and import it.

## 🔄 Update & Revert

```sh
# Update cxstatusline
cxstatusline update

# Remove the footer
cxstatusline revert
```

To check for a newer version without installing it, run `cxstatusline update --check`. Both update commands need `curl` on your `PATH`.

`cxstatusline update` updates the active footer for the current Codex home. After a manual upgrade or downgrade, run `cxstatusline install` in each home that should use that version. Older executables stay in place for other homes.

`cxstatusline revert` removes the registration and restores your previous selection if cxstatusline is still selected. Your layout settings stay in place. Run it before `npm uninstall -g cxstatusline`.

## 🚚 Coming from 0.26 or earlier

0.26 and earlier installed a patched Codex. 0.27.0 does not need one.

```sh
cxstatusline update
cxstatusline install
```

Before 0.10.0, `update` did not update cxstatusline itself. On those versions run `npm install -g cxstatusline@latest` instead of the first command.

`install` puts your own Codex back by running `npx cxstatusline@0.26.0 revert`, which needs the npm registry, then turns the footer on. Your settings are kept. If you stop it half way, you may have no `codex` command until you run it again. If Codex's background server started from a copy of the patched Codex, `install` removes that copy, and asks first when the server is running. Then start a new Codex conversation.

The `patch`, `policy`, `hook install`, `install --compile`, `install --codex-version` and `hook uninstall` commands are gone.

To go back to the patched build:

```sh
cxstatusline revert
npm install -g cxstatusline@0.26.0
cxstatusline install
```

0.26.0 stays on Codex 0.180.0 for good.

## 🏷️ Supported Versions

Codex **0.178.0 or later**. The package includes native executables for macOS and Linux on x64 or ARM64, and Windows on x64. `cxstatusline install` tells you if your Codex is too old.

## 🔍 How it Works

Codex has its own status line feature: it asks a "status line provider" for the footer. `cxstatusline install` registers cxstatusline as that provider. Codex sends it the session's details, and cxstatusline sends back the rows to draw. Nothing is patched, downloaded or compiled.

- The model never sees cxstatusline, and it adds nothing to the conversation.
- Git, pull request and custom commands run in the background, so a slow one never blocks the footer.
- cxstatusline itself contacts only the npm registry, when you run `cxstatusline update`, or `install` or `revert` on a patched setup, and GitHub, when you let the editor install fonts. The pull request widget runs your own `gh`.
- Settings are in `~/.config/cxstatusline/settings.json`, or under `XDG_CONFIG_HOME`.
- What was selected before is kept in `~/.local/state/cxstatusline/native-<id>.json`, one file for each Codex home.
- Codex writes two entries in its `config.toml`: `mcp_servers.cxstatusline` and `tui.status_line_provider`.

👉 For the design and a deeper look, see **[wiki.md](wiki.md)**.

## 🩺 Troubleshooting

Start with `cxstatusline doctor`.

- **No footer?** Start a new Codex conversation.
- **"Status line unavailable" in a resumed conversation?** Codex's background server still has the conversation from before the install. Stop it once with `codex app-server daemon stop`. This can interrupt work that is running in it.
- **"Status line failed"?** Start a new Codex conversation.
- **Only one row?** Outside fullscreen, Codex shows only one of cxstatusline's rows.
- **Missing CLI after changing Node.js?** Reinstall the npm package. If Codex still points to an older JavaScript registration, run `cxstatusline install` once.

## ⚠️ Known Limits

- Codex does not tell the footer how wide it is. On macOS and Linux the Terminal Width widget and the `full-until-compact` and `full-minus-40` layouts look it up from your own `codex` process. On Windows the widget stays hidden and Codex shortens rows to fit. It is too large while a side panel is open. See [terminal width](https://cxstatusline.adrijshikhar.dev/docs/editor/terminal-width/).
- Custom commands see only the variables Codex passes on. See [environment variables](https://cxstatusline.adrijshikhar.dev/docs/reference/environment-variables/).
- Git change counts need Git 2.26 or later.
- Dim text shows as a muted colour.
- A long gradient may have fewer colour steps.
- In fullscreen, Codex caps the footer at four rows, its own hint line included.

## 📄 License

MIT © [Adrij Shikhar](https://github.com/adrijshikhar). See [LICENSE](LICENSE) for details. OpenAI Codex remains separately licensed under Apache-2.0.
