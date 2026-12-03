#!/bin/sh
# Install the tracked project hooks into this checkout's .git/hooks so a fresh
# clone gets the same pre-commit content check and pre-push identity check as
# the canonical tree.
#
# Why .git/hooks and not core.hooksPath: this workspace pairs the project hooks
# with an environment-managed isolation guard that also lives in .git/hooks and
# already delegates to .githooks. Pointing core.hooksPath at .githooks would
# skip that guard, so we install thin delegators instead and never replace a
# guard this project does not own.
#
# Run once per clone: sh scripts/install-hooks.sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
hooks="$root/.git/hooks"
[ -d "$root/.githooks" ] || { printf 'install-hooks: .githooks missing\n' >&2; exit 1; }
[ -d "$hooks" ] || { printf 'install-hooks: not a Git checkout\n' >&2; exit 1; }

cd "$root"
# .githooks must stay executable; the delegators call them with `sh` regardless.
chmod +x .githooks/pre-commit .githooks/pre-push 2>/dev/null || true

write_delegator() {
    name=$1
    target=$hooks/$name
    marker='# EMPocket project hook delegator'
    if [ -f "$target" ] && ! grep -Fq "$marker" "$target" 2>/dev/null; then
        printf 'install-hooks: %s exists and is not ours; leaving it in place\n' "$name" >&2
        return 0
    fi
    cat > "$target" <<EOF
#!/bin/sh
$marker
set -eu
root=\$(git rev-parse --show-toplevel)
exec sh "\$root/.githooks/$name" "\$@"
EOF
    chmod +x "$target"
    printf 'install-hooks: installed .git/hooks/%s\n' "$name"
}

write_delegator pre-commit
write_delegator pre-push
printf 'install-hooks: done; tracked hooks now apply to commits and pushes in this clone\n'
