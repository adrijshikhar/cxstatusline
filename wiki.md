# Architecture & Technical Deep Dive

`cxstatusline` shows a customizable footer in the [OpenAI Codex CLI](https://github.com/openai/codex). It uses Codex's own status line feature, so Codex stays as you installed it.

This document describes how the footer is produced, how it is installed, and how it is removed. For install and daily use see the [README](README.md).

---

## 1. How the footer reaches Codex

Codex 0.178.0 and later let a tool supply the footer through an MCP server, called a "status line provider". Codex starts the native Rust executable with the `provider` argument and talks to it over stdio.

```
┌────────────────────────────────────────────────────────┐
│                    OpenAI Codex CLI                    │
└─────────────┬────────────────────────────▲─────────────┘
              │ session snapshot           │ rows to draw
              ▼                            │
┌────────────────────────────────────────────────────────┐
│           cxstatusline provider (Rust)                 │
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

npm, curl and Homebrew distribute the same Rust executable for each platform. The npm package includes all five builds. Its Unix shell launcher checks the host and SHA-256 before replacing itself with the matching program. On Windows, npm runs a package-local preinstall script before creating its command links. The resulting batch launcher checks the executable with `certutil`. Only legacy registrations that explicitly call `node dist/cxstatusline.js provider` still use Node at runtime. Run `cxstatusline install` again in those homes.

The release workflow accepts stable tags such as `v0.28.0` and publishes native archives, SHA-256 checksums and `cxstatusline.rb` to GitHub Releases. The curl installer needs those archives and checksums to be public. Homebrew also needs the formula published in `adrijshikhar/homebrew-tap`. For automatic publication, configure `HOMEBREW_TAP_TOKEN` in the `homebrew` environment with contents write access scoped to the tap. Without that token, a maintainer can copy the verified release formula to `Formula/cxstatusline.rb` in the tap.

Retry publication by dispatching `publish.yml` at the same tag. It reuses the original release files after verifying their GitHub digests, checksums, formula, commit and native binaries. A matching npm integrity hash skips publication so the tap can be retried independently. If npm has no package yet, every file in the original package must match the verified rebuild. A partial upload or conflicting digest stops publication. Recover missing files from the original run’s verified `release-assets` artifact before retrying. Never overwrite a public archive to force a retry.

When you run `cxstatusline install`, the CLI performs these checks and changes.

1. Find stock Codex and check for version 0.178.0 or later. Ask to update an older version or replace another footer.
2. Copy the native executable to a versioned directory and verify its permissions, checksum and footer response.
3. Back up existing settings before changing them. When moving from 0.26 or earlier, run `npx --yes cxstatusline@0.26.0 revert` to restore stock Codex.
4. Register the executable with Codex and select its footer. A fresh Codex process confirms the selection. If confirmation fails, recovery checks the acknowledged user-layer revision with a fresh Codex process and checks the file contents and target again before restoring the original. If the revision cannot be verified or another edit is detected, recovery leaves the file in place. Compare it with the backup printed during installation before retrying.

Then start a new Codex conversation. Conversations that Codex's background server had already loaded need that server stopped once (`codex app-server daemon stop`).

### Files

| File | Contents |
|---|---|
| `~/.config/cxstatusline/settings.json` (or under `XDG_CONFIG_HOME`) | Your layout, shared with the editor |
| `~/.local/state/cxstatusline/native-<id>.json` | What was selected before, one file for each Codex home |
| `~/.local/state/cxstatusline/backup/<date and time>/` | Your files from before `install` or `revert` changed them |
| `$XDG_DATA_HOME/cxstatusline/bin/<version>/` | Verified executable for this version. The data directory defaults to `~/.local/share` or Windows `%LOCALAPPDATA%`. |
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
