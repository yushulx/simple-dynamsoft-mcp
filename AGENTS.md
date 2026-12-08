# AGENTS.md

## Purpose
This file is the operational guide for coding agents working in `simple-dynamsoft-mcp`.
Use it as the default source for build/test workflows and coding conventions.

## Project Snapshot
- Runtime: Node.js ESM (`"type": "module"`), Node >= 18 required.
- Main entrypoint: `src/index.js`.
- Server factory: `src/server/create-server.js`.
- Test framework: built-in `node:test` + `node:assert/strict`.
- Key domains: MCP tool registration, resource indexing, RAG providers, data bootstrap/submodule sync.
- Public MCP surface: `dwt`, `ddv`, `dbr`, `mrz`, `mds`, `bbs`; `dcv` may still appear in internal resource or version wiring, but do not expose it as a selectable product in tool parameters. Product-selection guidance (`doc://product-selection`, `CAPABILITY_FACTS`) may recommend DCV components (Camera Enhancer, Label Recognizer, Document Normalizer, Code Parser) when no packaged product covers a use case.
- **Deliberate exception — license tools.** The `product` parameter of `prepare_trial_license`, `get_trial_license`, `get_license_guide`, `describe_license`, and `get_trial_page_url` accepts the full portal catalog (`dcv`, `dbr`, `dwt`, `ddv`, `mrz`, `mds`, `mwc`, `dwt-ddv`), including `dcv`. The portal's trial-license form is keyed on its own catalog, not on this server's product list, so trimming it would make the tools unable to request the license the portal actually issues. This exception applies to license tool parameters only — the documentation tools still must not expose `dcv`, and the server `description` must still not mention DCV or Capture Vision.
- License tools (`src/license/`, registered by `src/server/tools/register-license-tools.js`) reach the Dynamsoft customer portal: local cache -> portal license list (read-only) -> portal request (spends a trial request) -> interactive Google sign-in over CDP with Node's built-in WebSocket (Node >= 22; older runtimes get an actionable message instead of a crash). Set `MCP_LICENSE_TOOLS=off` to leave them out — required for a shared HTTP deployment, where a remote caller must not be able to open a browser on the host. `prepare_trial_license` returns a status only, never the key; `get_trial_license` returns the key. Credentials live under `DYNAMSOFT_LICENSE_HOME` (default `~/.dynamsoft-license-mcp`).
- Test-image generators (`src/generators/`, registered by `src/server/tools/register-generator-tools.js`) expose `generate_test_images`, `generate_mrz_test_images`, and `describe_test_image_generators`. They are seeded and deterministic (same seed and settings = same test cases), write PNGs plus `annotations.json` (`barcode-benchmark/1.0` / `mrz-benchmark/1.0`), and are engine-only: no HTML/CSS/UI was ported. `output_dir` must stay inside `MCP_TEST_IMAGE_DIR` (default `os.tmpdir()/dynamsoft-test-images`) so a remote caller cannot write anywhere else; set `MCP_TEST_IMAGE_TOOLS=off` to remove the tools entirely. Rendering uses `@napi-rs/canvas`, an **optional** native dependency imported lazily — a platform without a prebuilt binary must still start the server and get a `CanvasUnavailableError` message from these tools. Barcode encoding uses `bwip-js` (pure JS, no dependencies). Bundled assets live in `src/generators/assets` (OCR-B font, 36 webp backgrounds).
- Ground truth is computed, not estimated: rotation, perspective, crop and downscale compose into one homography, and the same matrix transforms the annotation corners. The barcode oracle is what a decoder returns (EAN-13 and MSI gain a check digit, an odd-length ITF gains a leading zero, Codabar loses its start/stop characters). MRZ check digits are read back from the generated line, so the annotation can never disagree with the pixels, and the MRZ band is never cut by the crop. MRZ identities are anchored to a fixed reference year, not the clock, so a baseline stays reproducible across years.
- `bbs` (Batch Barcode Scanner) is an Android/iOS app, not an SDK: docs only (`data/documentation/batch-barcode-scanner-docs`, edition `mobile`, platforms `android`/`ios`, registry key `bbs-mobile`), no samples. Each app's version comes from its own `app/release-notes/<platform>.md` (highest `## x.y.z` heading; `release-notes-headings` strategy in `scripts/sdk-version-sources.mjs`) and is stored at `bbs-mobile.platforms.<platform>.version`; `bbs-mobile.version` is their max (the docs-set label that drives `latestMajor` and the URIs of generic pages). The platform release-notes pages carry their own platform version in the URI, and `get_index` lists `platformVersions`. `get_quickstart`, `list_samples`, and `get_sample_files` return reference links (`buildBbsAppReferenceResponse`) instead of code.
- Shared Capture Vision docs: DCV pages that DBR docs or DBR sidebars (`_includes/`) link to are indexed under `dbr` (tags `shared`, `capture-vision`; real `capture-vision/docs` URL; `sourceVersion` = DCV version). Selection lives in `src/server/resource-index/shared-docs.js`; a DCV source whose minor/build does not match the DBR edition is skipped with a `shared_docs_version_mismatch` warning.
- Doc URIs are `doc://{product}/{edition}/{platform}/{version}/{path}`, where `path` is the source file path without `.md`, without the `programming/<lang>/` prefix, and with trailing `/index` dropped (full source path on collision). Shared DCV pages use `dcv/...` or `dcv-core/...` paths.
- Sample links: `src/server/resource-index/sample-source.js` maps a sample path to its GitHub URL (repo and branch from `data-manifest.json`; a file-backed sample links its folder when it owns it). `get_sample_files`, `list_samples`, `search`, and `get_quickstart` show it.
- Links-only delivery: HTTP requests to `/mcp?delivery=links` (or header `X-Sample-Delivery: links`) build a server whose tool results and resources omit code blocks and sample file contents (`src/server/helpers/delivery.js`). The Azure deployment is shared, so this is per connection, never a deployment-wide switch.
- Gemini index builds are incremental: every cached chunk carries a hash of model + text, and a build reuses vectors from any cache, checkpoint, or seeded previous release in `RAG_CACHE_DIR`, embedding only new or changed chunks (`RAG_REBUILD=true` forces a full re-embed). `scripts/seed-rag-cache.sh` seeds from the latest release; release and CI use it. Index builds happen only in the release workflow. In CI, `test_gemini_provider` runs only on pull requests that do not change indexed content (`data/`, resource-index code, `src/rag/search-utils.js`, `src/rag/config.js`); it seeds the latest release index (failing if none is seeded) and embeds only test queries, with `RAG_MAX_EMBED_CHUNKS=50` as a backstop. PRs that change indexed content skip Gemini verification.

## Repository Rules Discovery
Checked for repository-level editor-agent policy files:
- `.cursor/rules/**`: not found
- `.cursorrules`: not found
- `.github/copilot-instructions.md`: not found

If any of these files are added later, treat them as higher-priority guidance and update this file.

## Install / Build / Run
- Install dependencies: `npm ci`
- Start server (stdio transport): `npm start`
- Start server directly: `node src/index.js`
- Start HTTP transport: `node src/index.js --transport=http --host=127.0.0.1 --port=3333`

Notes:
- There is no dedicated `build` script right now.
- There is no dedicated `lint` script right now.

## Test Commands (Canonical)
High-signal test entrypoints from `package.json`:
- Full default suite: `npm test`
- Unit tests: `npm run test:unit`
- Lite integration pack: `npm run test:lite`
- Stdio integration: `npm run test:stdio`
- HTTP integration: `npm run test:http`
- Package runtime integration: `npm run test:package`
- Lazy hydration integration: `npm run test:lazy`
- Lexical-provider integration: `npm run test:lexical`
- Gemini-provider integration: `npm run test:gemini`
- Regression pack: `npm run test:regression`
- Retrieval-quality gate (real data, lexical, golden set): `npm run test:retrieval`
- Retrieval metrics report: `npm run eval:retrieval -- --show` (`--provider=gemini` needs `GEMINI_API_KEY` from a supported region; `--json=<path>` writes the report)

## Running A Single Test
Prefer direct `node --test` for single-file and single-test targeting.

Run one test file:
- `node --test test/unit/create-server.test.js`
- `node --test test/integration/stdio.test.js`

Run one named test (substring or regex pattern):
- `node --test --test-name-pattern "registers expected tool surface" test/unit/create-server.test.js`
- `node --test --test-name-pattern "\\[lexical\\] stdio integration works" test/integration/stdio.test.js`

Run multiple specific files:
- `node --test test/unit/create-server.test.js test/unit/server-helpers.test.js`

Useful debug variants:
- Keep sequential execution when needed: `node --test --test-concurrency=1 <file>`
- Show test isolation issues faster: run the exact file repeatedly before broad suites.

## Data / Metadata Commands
- Bootstrap submodules: `npm run data:bootstrap`
- Sync submodules: `npm run data:sync`
- Check submodule status: `npm run data:status`
- Update SDK versions: `npm run data:versions`
- Strict update validation: `npm run data:versions:strict`
- Verify SDK versions only: `npm run data:verify-versions`
- Strict verify wiring: `npm run data:verify-versions:strict`
- Regenerate lock manifest: `npm run data:lock`
- Verify lock manifest: `npm run data:verify-lock`
- Verify doc resources: `npm run data:verify-docs`
- Prebuild RAG cache artifacts: `npm run rag:prebuild`

## CI Reality (What Must Stay Green)
From `.github/workflows/ci.yml`, core jobs are:
- `test_lite` (includes strict version wiring + lite tests)
- `test_lexical_provider`
- `test_lazy_hydration`
- `test_package_runtime_windows`
- `test_package_runtime_macos`
- `test_gemini_provider` (pull requests only; skipped without `GEMINI_API_KEY`)

When modifying server behavior, at minimum run:
1. `npm run test:unit`
2. `npm run test:lite`

When modifying indexing, ranking, or `test/fixtures/retrieval-golden.json`, also run `npm run eval:retrieval` and compare against the previous numbers; `npm run test:retrieval` enforces floors in the lexical CI job.

When modifying data/version logic, also run:
1. `npm run data:verify-versions:strict`
2. `npm run data:verify-lock`

## Code Style Guidelines

### Language / Modules
- Use plain JavaScript ESM (`import`/`export`), not TypeScript.
- Keep file extensions explicit in imports (example: `./module.js`).
- Prefer named exports for shared utilities; keep APIs explicit.

### Imports
- Keep imports grouped in this order when possible:
  1) Node built-ins (`node:*`)
  2) External packages
  3) Local project modules
- Within groups, keep ordering stable and readable (usually alphabetical or logical usage order).
- Avoid unused imports; do not leave commented-out imports.

### Formatting
- Match existing style: 2-space indentation, semicolons, double quotes.
- Keep lines reasonably compact; split long object literals and call args over multiple lines.
- Prefer trailing newline at EOF.
- Do not run broad reformatting on unrelated files.

### Naming
- `camelCase`: variables, functions, local helpers.
- `PascalCase`: classes and constructor-like entities.
- `UPPER_SNAKE_CASE`: module-level constants (especially defaults and limits).
- Use descriptive names tied to MCP/resource/RAG domain terms.

### Types And Validation
- Runtime validation is preferred over static typing in this repo.
- Use `zod` schemas for MCP tool inputs (`inputSchema`) where applicable.
- Normalize and sanitize external/user-provided inputs before use.

### Error Handling
- Throw `Error` for invalid runtime config and unrecoverable setup failures.
- In `catch`, normalize unknown errors with `error instanceof Error ? error.message : String(error)`.
- For MCP tool failures, return structured error payloads (for example `{ isError: true, content: [...] }`) instead of crashing.
- Log meaningful diagnostics through observability helpers (`logEvent`, RAG logger functions).

### Async / Control Flow
- Use `async`/`await` over raw promise chains for readability.
- Keep startup flow explicit (data readiness -> server start -> optional prewarm).
- Avoid hidden side effects in utility functions; return explicit data.

### Testing Conventions
- Use `node:test` and `node:assert/strict`.
- Keep test names behavior-focused and specific.
- Add unit tests for pure logic and integration tests for transport/runtime paths.
- Gate provider-specific behavior with existing env toggles rather than hard-coding.
- The expected tool surface lives in `test/fixtures/expected-tools.js` and is shared by `test/unit/create-server.test.js`, `test/integration/helpers.js`, and `test/server.test.js`. Add a new tool there (with its expected annotations) instead of editing three lists; `expectedToolNames(env)` honours `MCP_LICENSE_TOOLS` / `MCP_TEST_IMAGE_TOOLS`.
- Generator tests that render pixels must skip (`t.skip`) on `CanvasUnavailableError` rather than fail, because `@napi-rs/canvas` is an optional native dependency. Tests that touch license state must set `DYNAMSOFT_LICENSE_HOME` to a temp dir.

## File / Change Boundaries
- Do not edit submodule payloads under `data/documentation/*` or `data/samples/*` unless explicitly requested.
- Avoid manual edits to generated metadata files when scripts exist:
  - `data/metadata/dynamsoft_sdks.json` -> update via `npm run data:versions`
  - `data/metadata/data-manifest.json` -> update via `npm run data:lock`
- Keep PRs/task changes narrowly scoped; do not mix refactors with behavior changes unless required.

## Agent Completion Checklist
Before handing off work:
1. Run targeted tests for changed areas (single-file or named-test runs are fine first).
2. Run broader suite(s) that match risk (`test:unit`, `test:lite`, etc.).
3. Run data verification commands when touching metadata/data bootstrap/version sync.
4. Confirm no accidental edits in submodule content.
5. Summarize commands run and outcomes in the handoff.
