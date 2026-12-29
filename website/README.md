# cxstatusline website

Astro 5, Tailwind CSS 4, Anime.js 4, and TypeScript follow the Binsight website stack. `src/pages/index.astro` composes the page; `src/layouts/BaseLayout.astro` owns the document. Section markup belongs in `src/components/`. All authored appearance belongs in `src/styles/`: tokens, shared page styles, and playground styles. No inline styles or embedded style blocks in Astro components. The terminal library owns its runtime-measured geometry.

Page order: hero, full-width desktop playground, explanation/features, local installation, FAQ, footer. Mobile hides the entire playground section and does not boot the editor. Enable the development-only Agentation toolbar with `PUBLIC_ENABLE_AGENTATION=1`.


The landing page uses the approved system sans-serif stack and self-hosted IBM Plex Serif italic for the hero emphasis. Typography is declared in `src/styles/tokens.css`.

Local proof using the existing cxstatusline Ink App and preview renderer. No Node runtime boots in the browser.

The first visit shows the default footer. Narrow desktop previews use compact values until a layout is saved. On phones the static excerpt shows context, Git, and weekly usage. Save & Exit shows a local demo composer and the real saved footer; Edit layout returns to the same saved configuration. Browser storage uses `cxstatusline.playground.settings.v1`; downloads contain the defaults until a saved layout replaces them. The composer is sample-only and sends nothing. Native path import/export remains unavailable in the browser.

From `website/`, run `rtk bun install`, then `rtk bun run dev`. To serve the production build run `rtk bun run build` then `rtk bun run preview`.

Use the terminal keyboard controls. Ctrl+S saves while editing; Save & Exit opens the composer preview. On reload, a valid browser-saved configuration opens that preview, while no saved configuration shows the default preview. Path-based import/export and host commands are unavailable; Custom Command only displays its existing placeholder preview. Font detection cannot inspect host fonts.

Ink Web is pinned to 0.2.0. All application Ink imports resolve to its prebundled renderer; native CLI dependencies are unchanged. Browser-only aliases reject host IO instead of silently accepting writes. No dependency source patches are required.

Regenerate the version-free 1200×630 social image with `bun scripts/generate-og-image.ts` from `website/` after installing Playwright Chromium.

## Browser tests

From the repository root, `bun run test:website:e2e` runs the full Chromium suite in development and production. For an optional second check of the production editor, set the absolute path to a [Blood Browser executable](https://github.com/context-dot-dev/blood-browser/releases). We tested v0.1.12 on Apple silicon.

```sh
BLOOD_BROWSER_PATH=/absolute/path/to/blood-browser bun run test:website:e2e:blood
```

This runs the same `test/edit-preview.spec.ts` assertions through Playwright. Chromium remains the reference for the full suite because Blood differs in mobile layout, focus styling, time zone names and audio support.

## Documentation

Starlight builds `/docs/` from `src/content/docs/docs/`; `src/docs/sidebar.mjs` has the order. Its styles are in `src/styles/docs.css` and reach no other page.

The examples are drawn by cxstatusline's own renderer, once while the page is built and again in the browser: `Widget.astro` for one widget with its keys, `YourFooter.astro` for the whole layout. A new key needs a name in `src/docs/widget-keys.ts`, and a new widget a place in `src/docs/pages.ts` and on that page; the tests say so. The layout is the one of the landing page's editor, in the same place in the browser.

## Cloudflare Pages

The `cxstatusline` Pages project builds from the repository root with `bun install --frozen-lockfile && cd website && bun install --frozen-lockfile && bun run build` and publishes `website/dist`. Production deployments from `main` are disabled pending an intentional release. Preview deployments are limited to `*preview*` and the slash-form companion `preview/*`; their `*.cxstatusline.pages.dev` URLs require Cloudflare Access sign-in as `adrijshikhar26@gmail.com`. The production custom domain is `cxstatusline.adrijshikhar.dev`.
