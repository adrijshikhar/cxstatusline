# Security

## Supported versions

Fixes target the latest cxstatusline release. Maintainer response is best effort; this is not
an OpenAI service.

## What runs

- cxstatusline does not change or replace Codex. It uses Codex's own status line feature.
  Nothing is patched, downloaded or compiled.
- Codex starts the footer process itself, for each conversation, and may start more than one.
  The model never sees cxstatusline, and it adds nothing to the conversation.
- The footer runs other programs with your account's rights: Git, your own `gh` for the pull
  request widget and for layouts with a custom command, and your custom commands. Some widgets and layouts also use system tools to
  read memory use or the terminal width.
- **Custom commands run with your user's rights.** A `custom-command` widget runs the shell
  command stored in `settings.json` (`commandPath`). Treat it like a line in your shell startup
  file. cxstatusline never creates such a command itself. Imported presets show every command in
  the preview before they are applied. Check them before you apply a preset from someone else.
- A custom command that hangs outlives the footer process only if that process is killed with SIGKILL.

## What it contacts

- cxstatusline contacts the npm registry when you run `cxstatusline update`. The update is then
  installed by your package manager, or by `git pull` and a rebuild in a source checkout.
- The pull request widget and layouts with a custom command run your own `gh`, which contacts
  GitHub with your login.
- `cxstatusline install` can update Codex with `codex update`, when you agree. With the
  patched Codex of 0.26 or earlier, `install` and `revert` run `npx cxstatusline@0.26.0 revert`
  once, which fetches that release from npm.
- A custom command can contact anything you could from a shell.
- Codex's own network use is unchanged.

## Which files it writes

| Purpose | Default path |
| --- | --- |
| Settings, shared with the editor | `~/.config/cxstatusline/settings.json` |
| What was selected before `cxstatusline install`, one file for each Codex home | `~/.local/state/cxstatusline/native-<id>.json` |
| Cache, written only by `cxstatusline render` (token speed history, Git answers, command output) | `~/.cache/cxstatusline/` |
| Copies of Codex's `config.toml` and `hooks.json` and of `settings.json`, made before `install` or `revert` changes anything (folder 0700, files 0600, never deleted) | `~/.local/state/cxstatusline/backup/` |

XDG variables can move these. `cxstatusline install` also adds two entries to Codex's
`config.toml`, written by Codex itself: `mcp_servers.cxstatusline` and
`tui.status_line_provider`. `cxstatusline revert` removes the footer, puts back what was
selected before and keeps your settings.

When you move from 0.26 or earlier (the patched build), `install` also has 0.26.0 put your own Codex
back and remove the patched files, then removes the patched copy of Codex's background server.

No administrator rights are needed; do not run with sudo. Files are protected by your account
permissions, not encrypted. Settings and command output may contain personal paths or other
private data; redact them before you share them.

## Reporting a vulnerability

Please report vulnerabilities privately using the **[Report a vulnerability](https://github.com/adrijshikhar/cxstatusline/security/advisories/new)** button in this repository's GitHub Security Advisories tab.

Include CX and Codex versions, OS/architecture, a minimal reproduction, impact assessment, and redacted `cxstatusline doctor` output. Never attach tokens, API keys, or unredacted session logs.

