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

## Supported Codex

Supported Codex is 0.178.0 and later, checked daily by `.github/workflows/native-footer.yml`.
The live tests (`bun run test:live`) must never touch the developer's own Codex or its configuration.

## Pull request reviews

For PR and branch reviews, use the [review skill](.agents/skills/pr-review/SKILL.md) and [review guide](docs/pr-review.md) from a trusted checkout. Default to a private report. Review alone never authorizes fixes, GitHub writes, merging or publishing.
