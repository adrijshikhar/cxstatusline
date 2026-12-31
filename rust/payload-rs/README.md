# Payload v1 in Rust

This is a test-only port of `parsePayload` from [src/payload.ts](../../src/payload.ts).
The CLI and npm package still use TypeScript. No Rust tooling is needed for normal development.

## Compare the implementations

Use [Rust Anything 6.5.0](https://github.com/erkamyaman/rust-anything/releases/tag/v6.5.0),
Rust 1.97 or newer with rustfmt and Clippy, Node 22, and Bun. From the repository root after
`bun install --frozen-lockfile`, run

```sh
(
  set -e
  cd rust/payload-rs
  rust-anything refresh .
  node inputs.mjs > inputs.jsonl
  rust-anything record . --messages --inputs inputs.jsonl
  rust-anything gate .
)
bun test --preload ./rust/payload-rs/test-preload.ts ./test/payload.test.ts ./test/render.test.ts
```

Run `refresh` before using Cargo in a fresh checkout. It generates the Node bindings
and Rust helpers. Edit `src/port.rs` for parser changes and `inputs.mjs` for cases.
The gate builds the module, runs Rust tests, and compares results and error messages
against TypeScript. Recordings and generated bindings stay local.

The preload restores the TypeScript `PayloadError` class for in-process tests.
The renderer test that spawns a new Bun process still uses TypeScript.
Before switching the CLI, check performance and resolve differences for lone UTF-16
surrogates and unusual version values such as deeply nested arrays.
