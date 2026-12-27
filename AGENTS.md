# Agent Guidelines & Workflow Rules

## Branch & Pull Request Policy

- **Never push directly to `main`**: Direct pushes to `main` are strictly blocked by both remote branch protection (`enforce_admins: true`) and local pre-push git hooks.
- **Always use Git Worktrees for Development**: All feature, bugfix, and chore development must occur within an isolated git worktree created in `.worktrees/<branch-name>` off `main`. Never perform code edits directly in the primary checkout.
  ```bash
  git worktree add .worktrees/<branch-name> -b <branch-name> main
  cd .worktrees/<branch-name> && bun install --frozen-lockfile
  ```
- **Always branch off `main`**: Create a descriptive branch for your work:
  - `fix/<issue-or-topic>` for bug fixes
  - `feat/<feature-name>` for new features
  - `chore/<task-name>` for maintenance, configurations, or CI adjustments
  - `ci/<task-name>` for GitHub Actions workflows
- **Always open a Pull Request**:
  - PR titles MUST follow Conventional Commits format (`fix: ...`, `feat: ...`, `chore: ...`, etc.) so release-please and release pipelines can parse changelogs properly.
  - Provide a clear summary and verify that local tests (`bun test ./test ./src`) pass before submitting.

## Code that looks unused

This code is not connected yet. It is half of a feature, not dead code: do not remove it without the owner's word.

- `color-sanitize.ts`, `getColorDisplayName`: choosing the colour level in the editor
- `buildConfigWarningBadge`: a warning in the footer when the settings file is broken
- `global-command-resolution.ts`, `package-manager-executable.ts`: a warning when another copy comes first on the PATH
- `encodeGitRefForUrlPath`, `open-url.ts`: links to GitHub
- `getJjChangeCounts`: added and removed lines in jj repositories
- `cache-metrics.ts`, `getContextWindowTurnCacheTokens`: cache widgets
- `currency.ts`: cost widgets
- `no-proxy.ts`: update check
- `canDetectTerminalWidth`, `replaceSpacesForOutput`: terminal hints, and spaces after icons
- the setters in `effort-style.ts`: colours for each thinking level

## Supported Codex

Supported Codex is 0.178.0 and later, checked daily by `.github/workflows/native-footer.yml`.
The live tests (`bun run test:live`) must never touch the developer's own Codex or its configuration.
