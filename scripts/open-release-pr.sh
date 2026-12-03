#!/bin/sh
# Submit an already committed topic branch. Never pushes to main or production.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
cd "$root"
sh scripts/verify-project.sh --local
branch=$(git branch --show-current)
case "$branch" in ''|main|production) echo 'Use a dedicated topic branch.' >&2; exit 1;; esac
[ -z "$(git status --porcelain)" ] || { echo 'Commit or preserve local changes before submission.' >&2; exit 1; }
command -v gh >/dev/null || { echo 'Install GitHub CLI and authenticate first.' >&2; exit 1; }
gh auth status --hostname github.com
git fetch --no-tags origin refs/heads/main:refs/remotes/origin/main
base=$(git rev-parse refs/remotes/origin/main)
git merge-base --is-ancestor "$base" HEAD || { echo 'Topic branch is behind main; integrate current main and retest.' >&2; exit 1; }
[ "$(git rev-parse HEAD)" != "$base" ] || { echo 'No changes to submit.' >&2; exit 1; }
node scripts/check-release-revision.cjs "$base"
git push --set-upstream origin "refs/heads/$branch:refs/heads/$branch"
repo=aalimd/EMPocket
pr=$(gh pr list --repo "$repo" --base main --head "$branch" --state open --json number --jq '.[0].number // empty')
if [ -z "$pr" ]; then
    gh pr create --repo "$repo" --base main --head "$branch" --fill
    pr=$(gh pr list --repo "$repo" --base main --head "$branch" --state open --json number --jq '.[0].number // empty')
fi
[ -n "$pr" ] || { echo 'Could not resolve the open PR.' >&2; exit 1; }
# Only request auto-merge when server-side classic protection demonstrably
# requires current checks AND a review, without an administrator exemption.
# Ruleset-only installations can use GitHub's UI after verifying equivalent rules.
protected=$(gh api "repos/$repo/branches/main/protection" --jq '
  .required_status_checks as $checks | .required_pull_request_reviews as $reviews |
  (($checks.contexts // []) + [$checks.checks[]?.context]) as $names |
  ($checks.strict == true and ($names | index("EMPocket identity") != null) and
    ($names | index("EMPocket release validation") != null) and
    ($reviews.required_approving_review_count // 0) >= 1 and $reviews.dismiss_stale_reviews == true and
    .enforce_admins.enabled == true and .allow_force_pushes.enabled == false and .allow_deletions.enabled == false and
    (($reviews.bypass_pull_request_allowances // {}) | [.users[]?, .teams[]?, .apps[]?] | length) == 0)' ) || {
    echo "PR #$pr is open; protection could not be verified, so auto-merge was NOT requested." >&2; exit 1;
}
if [ "$protected" != true ]; then
    echo "PR #$pr is open; required branch protection is incomplete. Auto-merge NOT requested." >&2
    exit 1
fi
gh pr merge "$pr" --repo "$repo" --auto --squash
