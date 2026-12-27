# Contributing

Keep changes small. Discuss larger changes in an issue first. Use the Node.js version in
`package.json` `engines` and Bun 1.4+. The website needs Node.js 22.23.4 or later, because of Astro.

```sh
bun install --frozen-lockfile
bun run typecheck
bun test ./test ./src
bun run build
bun run check:package
```

The package check installs a tarball into a temporary directory and exercises it; it does not
touch your Codex. The build regenerates dependency notices from actual bundle inputs and fails
on missing license text. Reviewed supplements live in `licenses/`.

## Live tests

The live tests run the footer in a stock Codex:

```sh
bun run test:live
```

They download a stock Codex into a temporary folder. Set `CODEX_VERSION` to choose one
(0.178.0 or later):

```sh
CODEX_VERSION=0.178.0 bun run test:live
```

They must never touch your own Codex or its configuration. Keep it that way when you change them.

A daily check, `.github/workflows/native-footer.yml`, installs the newest stock Codex, runs the
live footer test against it, checks that the model request still names nothing of ours, and opens
an issue if either fails.

Preserve copied ccstatusline UI/widget behavior and attribution. Unsupported Claude integrations
remain outside the catalog. No `@ts-nocheck`. Include reproduction and test evidence in PRs.
Never commit credentials, personal settings, logs or private planning documents.
See [SECURITY.md](SECURITY.md) for sensitive reports.

## Branching & Pull Requests

Direct pushes to `main` are strictly blocked. All contributions—whether from humans or AI agents—must follow this workflow:

1. Always create a dedicated git worktree for your branch:
   ```sh
   git worktree add .worktrees/<branch-name> -b <branch-name> main
   cd .worktrees/<branch-name>
   bun install --frozen-lockfile
   ```
   Branch naming follows conventions: `feat/...`, `fix/...`, `chore/...`, `ci/...`.
2. Verify all local checks pass: `bun test ./test ./src && bun run typecheck && bun run build && bun run check:package`.
3. Push your branch: `git push -u origin <branch-name>`.
4. Open a Pull Request using Conventional Commits format in the title (e.g. `fix: ...` or `feat: ...`).

## Regenerate the README demo

Install [VHS](https://github.com/charmbracelet/vhs) (`brew install vhs` on macOS),
then run `bun run demo` from the repository root. VHS also requires ttyd and ffmpeg;
Homebrew installs its dependencies. The recording drives the real configurator using
built-in sample previews, `docs/demo-settings.json`, and a fresh temporary XDG config
directory, never your settings.
It does not start Codex. Temporary demo settings remain under
`/tmp/cxstatusline-demo.*` for inspection.

Edit `docs/demo.tape` when menu navigation changes, regenerate `docs/demo.gif`, and
watch the animation before committing both. Open it in a browser (macOS Preview shows
individual frames). Keep sample data in recordings; do not record personal sessions.
