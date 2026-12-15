# The EM Pocket — Deployment & Architecture

This is a self-contained static PWA for emergency medicine cardinal presentations, ECG interpretation, and shift decision support. There is no application compilation, database, PHP runtime, or environment file. Deployment stages a runtime-only package and validates it before publication.

## Documentation & Audit Index

Learning and search verification: [usability tasks and limits](docs/LEARNING-USABILITY-2026-11-10.md).

Current implementation and next gates: [10 November delivery plan](docs/DELIVERY-PLAN-2026-11-10.md).

- **UI/UX & Design:** [8 October UI/UX audit and visual evidence](docs/UI-UX-AUDIT-2026-10-08.md) · [UI/UX completion & recorded-ECG attribution](docs/UI-UX-COMPLETION-2026-09-10.md)
- **Clinical Content:** [8 October clinical audit](docs/CLINICAL-AUDIT-2026-10-08.md) · [Historical September content audit](docs/CONTENT-AUDIT-2026-09-07.md)
- **Learning & Cases:** [Complete learning experience, verification and rollback](docs/COMPLETE-LEARNING-EXPERIENCE-2026-09-10.md) · [Student UX implementation and verification](docs/STUDENT-UX-IMPLEMENTATION-2026-09-07.md)
- **ECG Curriculum & Explorer:** [ECG Explorer](docs/ECG-EXPLORER.md) (73 teaching examples and 199 guided findings on pink ECG paper) · [ECG section technical architecture & caveats](docs/ECG-SECTION.md) · [9 September waveform accuracy review](docs/ECG-ACCURACY-2026-09-09.md) · [Single selection marker and consolidated viewer](docs/ECG-CONTROLS-2026-09-09.md) · [27-figure interactive audit](docs/ECG-INTERACTIVITY-2026-09-07.md) · [Historical 5 September ECG audit](docs/ECG-AUDIT-2026-09-05.md)
- **Release & Hosting Verification:** [10 September release audit](docs/RELEASE-VERIFICATION-2026-09-10.md) · [Deployment verification](docs/DEPLOYMENT-VERIFICATION-2026-09-10.md)

## Production: Cloudflare Workers (GitHub only)

Production is the existing Worker **`empocket`**, connected to [aalimd/EMPocket](https://github.com/aalimd/EMPocket). Its sole owner-approved custom domain is [pocket.theem.org](https://pocket.theem.org) (verified 3 December 2026). Previously used domains are not production release targets; do not reattach or redirect them without explicit owner approval. Do not change custom-domain routing or create another deployment to publish routine edits. The `empocket.pages.dev` Pages project is separate and does not follow `main`.

The tracked [`wrangler.jsonc`](wrangler.jsonc) fixes the exact Worker name, compatibility date, static asset output, and real 404 behavior. Its custom build runs `node scripts/package-workers.cjs` for an isolated output containing only tracked runtime files; `_headers` is retained and `.htaccess`, source documentation, test files, scripts, CI metadata and Git data are excluded. Dashboard-managed domains remain managed in the dashboard.

| Workers Builds setting | Value |
| --- | --- |
| Repository | `aalimd/EMPocket` |
| Production branch | `main` only |
| Root directory | `/` (repository root) |
| Build command | Leave empty; the tracked Wrangler custom build stages assets |
| Deploy command | `npx --yes wrangler@4.169.1 deploy` (pin to the verified version) |
| Non-production command | `npx --yes wrangler@4.169.1 preview` (isolated branch preview, not production) |
| Asset output | `.wrangler/em-pocket-workers` (from config, never `.`) |
| Runtime bindings | None |

The pinned commands must agree with the Cloudflare dashboard. The static-only Worker declares an empty `previews` block so the branch-preview command works without introducing production bindings or routes. Existing branch previews may have their own build settings; keep those aligned with the Previews Base configuration. Preview URLs are public unless separately protected. Do not manually deploy from a developer machine.

### Release procedure

For a clean, already committed topic branch, run `sh scripts/open-release-pr.sh`. It checks the repository identity, fetches current `main`, refuses stale branches, validates the release revision, pushes only the topic branch and opens (or reuses) a PR. It requests squash auto-merge only when it can verify server-side protections requiring both named checks, up-to-date branches, and an approving review with no administrator exemption. Otherwise the PR remains open for manual review. Enable GitHub auto-merge and automatic deletion of merged branches in repository settings. A reviewer must still approve the PR; no automation bypasses review. Configure the two required check names exactly as listed below.

The CI gate runs `node scripts/test-release.cjs` (all Node and browser tests, with zero skipped/cancelled/TODO tests required). PRs targeting `main` must also increase the service-worker revision and shared release token when app assets change. Older runs for the same PR are cancelled; the production branch is independently validated after merge. The isolated package generates a public `/release.json` containing the exact Git commit and runtime file SHA-256 digests. Following a merge, a read-only GitHub Actions job waits for this fingerprint on `pocket.theem.org`, checks key response MIME types, service-worker caching, asset digests and exclusion of development files. A failed verification is visible in Actions; investigate before further releases, using the approved rollback procedure if needed. The HTTP check does not replace real browser offline or physical-device review. Cloudflare remains the sole deployment mechanism.

1. Run `sh scripts/verify-project.sh --local` from the canonical checkout and create a named topic branch from current `origin/main`. Preserve the local isolation hooks.
2. Build with `node scripts/package-workers.cjs`; run `node --test tests/*.test.js` with Chrome installed. An optional local dry run is `npx --yes wrangler@4.169.1 deploy --dry-run --outdir .wrangler/empocket-dry-run` (no publication).
3. Push the topic branch to `origin` and open a PR to `main`. Require successful `EMPocket identity` and `EMPocket release validation` GitHub checks, preview validation, and a review. The repository owner must enforce these checks and direct-push/force-push restrictions in GitHub branch protection; workflow definitions alone do not enforce branch protection.
4. Merge the reviewed PR. Let Workers Builds deploy only the merge commit. Check the build log, exact SHA, Worker name, version and production traffic, then the release checklist below, including that `/README.md`, `/tests/style-audit.test.js`, `/dev/audit.html` are not served as runtime assets.
5. On a regression, stop further changes and make a reviewed revert PR to restore the previous known-good content. A production Worker rollback is an emergency owner-approved procedure; verify the recovered version and domains, and reconcile GitHub afterward. Never force push or manually overwrite the production deployment from a local tree.

### Legacy Pages and Apache/Hostinger (not production)

The compatibility-only command `sh dev/package-pages.sh` prepares `.wrangler/em-pocket-pages`, including Apache `.htaccess`. This is not the production Worker output, and must not be uploaded to any host without an explicit owner-approved migration. All app, manifest and service-worker URLs remain relative. `_headers` rules describe the Cloudflare site-root layout; mounting under a path would require matching header-rule prefixes.

The existing header rules revalidate the shell, JavaScript, CSS and manifest; `sw.js` additionally uses `no-store`. Images retain the existing seven-day browser cache. Host-managed headers, redirects and CDN behavior can differ; do not add a Cache Everything rule that overrides these policies.

See Cloudflare's official [Workers Builds configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/), [custom builds](https://developers.cloudflare.com/workers/wrangler/custom-builds/), and [static asset headers](https://developers.cloudflare.com/workers/static-assets/headers/).

## Release and offline updates

The current asset token is `20261215-atlas-v152`; `CACHE_VERSION` is `v351` in `sw.js`. When changing shipped assets, update the token in `index.html`, `manifest.json`, `sw.js`, the registration in `assets/app.js`, and local preview references, then increment the worker cache version. Upload the release together. Configuration-only header changes do not need a worker version bump.

The worker precaches the core shell and core assets only. The larger lazy extras — recorded ECGs, the cardiac atlas and the Vector/POCUS lab (`LAZY_ASSETS` in `sw.js`) — are not precached: they reach the cache when visited online or when the user chooses **Download all for offline** in Library or Settings, which shows per-section Ready/Not downloaded state, progress, safe cancel and retry of only the missing files. The in-app status says "Core ready offline" until those extras are downloaded, and only then "Ready for offline use — including recordings, atlas and lab". Opening a not-downloaded extra while offline shows a reconnect-and-download message instead of a broken screen. A new release uses a new cache, so extras are downloaded again after an update.

The worker precaches the canonical `./` shell because Pages redirects `/index.html` to `/`. Direct hash routes and offline `/index.html` requests fall back to that shell. Required asset failure or a mismatched MIME type prevents a new worker from activating. Runtime refreshes also validate MIME types before replacing cached assets; optional icon failure does not prevent core offline use. A new worker claims the app and notifies users to refresh. The worker handles only this app's entry points and shipped asset paths, including at the domain root. New cache names encode the exact installation path, preserving case and punctuation. Cleanup touches only that exact namespace; it does not clear saved progress or other apps' caches. Ambiguous legacy cache names are intentionally retained during this one-time naming change.

Do not change the installation origin/path when replacing an existing Hostinger deployment if its installed-app identity and local progress must be preserved. Moving to a different origin creates a separate PWA/storage context; this release does not migrate user data between domains.

## Release checklist

- Open the root page and one direct hash link.
- Check search, the severity chips, a red-flag checklist, theme controls, and Export PDF.
- In browser DevTools, confirm `manifest.json` and `sw.js` return HTTP 200 with no console errors.
- After the worker activates, disconnect and reopen `/#ecg`, `/#ecg-explorer~normal`, `/#dyspnea` and `/index.html#study` (prepend the installation directory on Hostinger).
- Verify an update from the previous installed release, refresh after the update message, and confirm saved progress remains.
- On actual Android/iOS devices, verify installation, icons, standalone launch, touch ECG controls and offline reopening.
- Inspect response headers for `/`, `sw.js`, `manifest.json`, `assets/app.js`, `assets/app.css` and an icon. Confirm there is only one effective Cache-Control policy per response and no server/cache-rule overrides.

### Repository hooks

This checkout ships two tracked hooks in `.githooks/`:

- `pre-commit` runs the fast content identity check (`verify-project.sh --content`) so a foreign or broken payload is refused before the commit is recorded.
- `pre-push` runs the full identity check (`verify-project.sh --push`), which also refuses the protected `main`/`production` branches, ref deletions and any destination that is not the sole `origin`.

After cloning, enable them once with `sh scripts/install-hooks.sh`. The script installs thin delegators into `.git/hooks/` and deliberately leaves any existing environment-managed hook (the workspace isolation guard) in place, so it never replaces a guard this project does not own. Do not set `core.hooksPath` to `.githooks`, because that would skip the environment guard.

`.gitattributes` normalizes line endings (`eol=lf`) and marks binary asset types, so a Windows or Linux contributor cannot introduce spurious CRLF-only diffs.

## Local verification

Run `node --test tests/*.test.js`. Deployment tests check local references, PNG dimensions, release-token consistency, header parity and worker offline/install behavior. The rule matcher is a local model, not Cloudflare’s production parser. Serve `dev/explorer.html` locally for ECG interaction checks. The older `dev/audit.html` uses `new Function` and is blocked by the production CSP; do not weaken CSP to run it. See [deployment verification](docs/DEPLOYMENT-VERIFICATION-2026-09-10.md) for results and manual checks.

`dev/style-snapshot.js` captures the computed style of **every** element in six views (phone and desktop, home / presentation / ECG / Explorer / shift) and can diff a refactor against a baseline, exiting non-zero on any change. Arrays are normalized, because `===` on two equal arrays is always false. It is how the module and deferral work below was proven inert, and it is the tool to use before touching `!important` in `app.css`.

The runtime scripts are ES modules, so they are fetched in parallel and no longer block first paint, and the 2.6MB recorded-ECG library is loaded on demand rather than at startup; it is a lazy offline extra, cached only after an online visit or the explicit Download all for offline action. See [docs/PERF.md](docs/PERF.md) for the first-load budget and the eager/lazy split.

`tests/style-audit.test.js` renders the real app in a phone viewport and asserts computed styles, because source-level tests cannot see what the cascade resolves to — that is how the printable step rail and the collapsed severity popup were found. It drives Chrome over `--remote-debugging-pipe` so it needs no dependency, and skips itself when no Chrome build is present. `tests/style-hygiene.test.js` keeps the stylesheet's unused-class count from growing; the layer order and z-index scale are documented at the top of `assets/app.css`, which is append-only and therefore order-dependent.

## Clinical content audit

See [the clinical audit](docs/CLINICAL-AUDIT-2026-10-08.md) for the reviewed inventory, corrections, primary guidance and verification limits. This is educational content with selected evidence checks, not independent clinical certification. See [content governance](docs/CONTENT-GOVERNANCE.md) for review cadence and change control, and [authoring](docs/AUTHORING.md) for how to add clinical content safely.
