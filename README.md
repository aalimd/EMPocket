# The EM Pocket — Deployment & Architecture

This is a self-contained static PWA for emergency medicine cardinal presentations, ECG interpretation, and shift decision support. There is no build step, database, PHP runtime, or environment file.

## Documentation & Audit Index

Learning and search verification: [usability tasks and limits](docs/LEARNING-USABILITY-2026-11-10.md).

Current implementation and next gates: [10 November delivery plan](docs/DELIVERY-PLAN-2026-11-10.md).

- **UI/UX & Design:** [8 October UI/UX audit and visual evidence](docs/UI-UX-AUDIT-2026-10-08.md) · [UI/UX completion & recorded-ECG attribution](docs/UI-UX-COMPLETION-2026-09-10.md)
- **Clinical Content:** [8 October clinical audit](docs/CLINICAL-AUDIT-2026-10-08.md) · [Historical September content audit](docs/CONTENT-AUDIT-2026-09-07.md)
- **Learning & Cases:** [Complete learning experience, verification and rollback](docs/COMPLETE-LEARNING-EXPERIENCE-2026-09-10.md) · [Student UX implementation and verification](docs/STUDENT-UX-IMPLEMENTATION-2026-09-07.md)
- **ECG Curriculum & Explorer:** [ECG Explorer](docs/ECG-EXPLORER.md) (69 teaching examples and 187 guided findings on pink ECG paper) · [ECG section technical architecture & caveats](docs/ECG-SECTION.md) · [9 September waveform accuracy review](docs/ECG-ACCURACY-2026-09-09.md) · [Single selection marker and consolidated viewer](docs/ECG-CONTROLS-2026-09-09.md) · [27-figure interactive audit](docs/ECG-INTERACTIVITY-2026-09-07.md) · [Historical 5 September ECG audit](docs/ECG-AUDIT-2026-09-05.md)
- **Release & Hosting Verification:** [10 September release audit](docs/RELEASE-VERIFICATION-2026-09-10.md) · [Deployment verification](docs/DEPLOYMENT-VERIFICATION-2026-09-10.md)

## Hostinger deployment

1. In hPanel, open **Websites → Manage → File Manager** and open the target site's `public_html` directory (or the subdirectory used by the intended subdomain).
2. Upload the runtime files (exclude `dev/`, `tests/`, `.git/` and audit documents), including the hidden [`.htaccess`](.htaccess) file and the full `assets` directory. `index.html` must sit directly in that web root.
3. Enable SSL / **Force HTTPS** in hPanel before testing. Service workers and installable PWAs require HTTPS in production.
4. If Hostinger caching is enabled, flush it once after upload. Then test the site in a private window, including a direct presentation link such as `https://your-domain.example/#dyspnea`.

## Cloudflare Pages deployment

Use the same static runtime files. `_headers` supplies Pages response headers; Apache uses `.htaccess`. Neither configuration file executes application code. No `_redirects`, Wrangler configuration, Pages Functions, Worker, database, dependencies or environment variables are needed. Hash fragments are handled by the app and are not sent to the server. `robots.txt` gives crawlers a real policy, and `404.html` is the custom not-found page: with it present an unknown path answers a genuine `404` instead of the app shell with `200`.

Recommended Git integration settings (repository root contains `index.html`):

| Setting | Value |
| --- | --- |
| Framework preset | None |
| Production branch | `main` (the current repository branch) |
| Root directory | Leave blank (repository root) |
| Build command | `sh dev/package-pages.sh` |
| Build output directory | `.wrangler/em-pocket-pages` |
| Environment variables / bindings | None |

For a completely build-free upload, use **Pages Direct Upload** with a folder containing `index.html`, `sw.js`, `manifest.json`, `robots.txt`, `404.html`, `_headers`, `.htaccess` and the full `assets/` directory. Exclude `.git/`, `dev/`, `tests/`, `docs/` and local/editor files. Keep `index.html` at the upload root, not inside another containing directory. The same runtime folder can be uploaded to Hostinger. Do not upload the separate EM-P paid application.

Run `sh dev/package-pages.sh` to prepare the runtime-only directory locally. For a Git-connected Pages project using the old root output, update both settings above before deployment. Track new runtime assets in Git so they are included. The `empocket` Direct Upload deployment can use the same directory.

Pages serves this upload at the site root. Hostinger can serve the same files at a root or subdirectory. All app, manifest and service-worker URLs remain relative. The `_headers` paths describe the Pages site-root layout; mounting the app beneath a Pages path would require corresponding header-rule prefixes. Hostinger can ignore `_headers` (or omit it from its upload); Pages does not interpret `.htaccess`.

Both hosts revalidate the shell, JavaScript, CSS and manifest; `sw.js` additionally uses `no-store`. Image responses retain the existing seven-day browser cache. Security values match, including the existing inline-script/style and Cloudflare Analytics allowances. No `unsafe-eval` or broad CORS allowance was added. Host-managed headers, redirects and CDN behavior can differ; do not add a Cache Everything rule that overrides these policies.

See Cloudflare's official [static HTML settings](https://developers.cloudflare.com/pages/framework-guides/deploy-anything/), [header syntax](https://developers.cloudflare.com/pages/configuration/headers/), and [serving/caching behavior](https://developers.cloudflare.com/pages/configuration/serving-pages/).

## Release and offline updates

The current asset token is `20261123-atlas-v108`; `CACHE_VERSION` is `v307` in `sw.js`. When changing shipped assets, update the token in `index.html`, `manifest.json`, `sw.js`, the registration in `assets/app.js`, and local preview references, then increment the worker cache version. Upload the release together. Configuration-only header changes do not need a worker version bump.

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

## Local verification

Run `node --test tests/*.test.js`. Deployment tests check local references, PNG dimensions, release-token consistency, header parity and worker offline/install behavior. The rule matcher is a local model, not Cloudflare’s production parser. Serve `dev/explorer.html` locally for ECG interaction checks. The older `dev/audit.html` uses `new Function` and is blocked by the production CSP; do not weaken CSP to run it. See [deployment verification](docs/DEPLOYMENT-VERIFICATION-2026-09-10.md) for results and manual checks.

`dev/style-snapshot.js` captures the computed style of **every** element in six views (phone and desktop, home / presentation / ECG / Explorer / shift) and can diff a refactor against a baseline, exiting non-zero on any change. Arrays are normalized, because `===` on two equal arrays is always false. It is how the module and deferral work below was proven inert, and it is the tool to use before touching `!important` in `app.css`.

The runtime scripts are ES modules, so they are fetched in parallel and no longer block first paint, and the 2.6MB recorded-ECG library is loaded on demand rather than at startup while staying in the worker precache for offline use. See [docs/PERF.md](docs/PERF.md) for the first-load budget and the eager/lazy split.

`tests/style-audit.test.js` renders the real app in a phone viewport and asserts computed styles, because source-level tests cannot see what the cascade resolves to — that is how the printable step rail and the collapsed severity popup were found. It drives Chrome over `--remote-debugging-pipe` so it needs no dependency, and skips itself when no Chrome build is present. `tests/style-hygiene.test.js` keeps the stylesheet's unused-class count from growing; the layer order and z-index scale are documented at the top of `assets/app.css`, which is append-only and therefore order-dependent.

## Clinical content audit

See [the clinical audit](docs/CLINICAL-AUDIT-2026-10-08.md) for the reviewed inventory, corrections, primary guidance and verification limits. This is educational content with selected evidence checks, not independent clinical certification. See [content governance](docs/CONTENT-GOVERNANCE.md) for review cadence and change control, and [authoring](docs/AUTHORING.md) for how to add clinical content safely.
