# EM-CPs: free main application

- This directory is the independent, free EM Pocket application.
- EM-P is a separate paid sibling. Do not modify that sibling while working on this application unless explicitly instructed.
- Keep the free runtime self-contained: local clinical data and scripts, no account requirement, subscription gate or paid API/content dependency.
- Preserve existing free progress and preference keys. Never read, migrate, clear or write paid `em-p-` keys.
- Keep PWA URLs relative and service-worker fetch/cache cleanup limited to this installation. Never clear all same-origin caches or unregister other applications' workers.
- When changing shipped assets, update release query strings and service-worker cache revision together.
- Run `node --test tests/*.test.js` and appropriate local browser checks for UI changes. Do not claim live deployment or physical-device testing without evidence.

<!-- WORKSPACE-ISOLATION-v1 -->
## Mandatory project isolation and safe development

- Canonical checkout: `/Applications/XAMPP/xamppfiles/htdocs/EM-CPs`.
- Repository: `aalimd/EMPocket`; permitted push remote: `origin`; policy: `write`; protected branch: `main` (also main and production).
- Read these instructions before work. Verify `pwd`, `git rev-parse --show-toplevel`, `git remote -v`, `git branch --show-current`, and `git status --short` before editing, committing, pushing or deploying. STOP if anything differs from the authorized project.
- Never edit, import, merge, copy code from, or push to a sibling application unless the owner explicitly authorizes that specific task. Never add a cross-project writable remote. Secondary/unregistered checkouts cannot publish pending explicit owner review.
- Preserve all existing user changes. Do not reset, clean, delete, rewrite history, force-push, bypass hooks or disable security checks. Work on a named project-specific development branch; use a reviewed PR for protected branches. Never disguise a bypass as a fix.
- Keep project environments, database connections, credentials, storage, cache namespaces, jobs, build outputs and deployment destinations independent. Use an isolated test database and synthetic data; never run development migrations/tests on production. Never commit secrets or private data.
- Make the smallest scoped change, inspect the diff, run relevant automated tests and a safe local smoke test. Do not describe untested behavior as verified. Check the exact repository, branch, commit, deployment target and domain before release; do not upload directly to a host unless the owner explicitly authorizes it.
- Keep a recoverable version before risky changes; after a release verify the correct app identity, core workflows and deployment status. Stop and report any mismatch, failed test, permission issue, or unsafe requested action rather than guessing. Recover via the approved rollback procedure; never force-rewrite the production branch.
<!-- END WORKSPACE-ISOLATION-v1 -->

## Publishing rules

- Run `sh scripts/verify-project.sh --local` before work or publish. The existing registered pre-push hook must retain its delegation to `.githooks/pre-push`; never replace or bypass another isolation guard. The tracked guard refuses direct pushes to `main` or `production`.
- Production is Cloudflare **Workers**, service `empocket`, connected to `aalimd/EMPocket`, branch `main`. Its sole verified and owner-approved custom domain is `pocket.theem.org` (3 December 2026). The previous domains are retired from this release target; do not reattach or redirect them without explicit owner authorization. The old `empocket.pages.dev` project is a separate legacy Pages deployment; do not publish to it or infer it is current. Never deploy to an unverified domain or different Worker.
- `wrangler.jsonc` defines the existing Worker and exclusively publishes `.wrangler/em-pocket-workers`, built by `node scripts/package-workers.cjs`. Never publish the repository root or include sources outside the tracked runtime allowlist. Do not add production bindings, routes, or credentials without explicit owner review.
- Require the GitHub checks `EMPocket identity` and `EMPocket release validation` before merging any PR. A successful preview alone is not a release check. The release check must run the entire Node and browser suite plus the pinned Wrangler dry run. A failed or skipped browser suite is not approval to merge.
- Push only the topic branch to GitHub; use a reviewed PR to `main`. Cloudflare Workers Builds automatically deploys `main`; do not upload to Cloudflare, Pages, or Hostinger directly. After merge, check Cloudflare build outcome, deployment version and exact merge SHA, root page, direct hash route, asset MIME types/headers, offline update, and exclusion of dev/test/docs files. If a production check fails, use a reviewed revert PR (or owner-approved Cloudflare rollback) and verify the recovered release.
