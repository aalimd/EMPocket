#!/bin/sh
# Fail closed if this checkout, Git target or release payload belongs to another project.
set -eu

expected='aalimd/EMPocket'
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
fail() { printf 'EMPocket identity check: %s\n' "$1" >&2; exit 1; }

valid_url() {
    case "$1" in
        https://github.com/aalimd/EMPocket|https://github.com/aalimd/EMPocket.git|git@github.com:aalimd/EMPocket|git@github.com:aalimd/EMPocket.git|ssh://git@github.com/aalimd/EMPocket|ssh://git@github.com/aalimd/EMPocket.git) return 0 ;;
        *) return 1 ;;
    esac
}

check_content() {
    [ -f "$root/.project-identity" ] || fail 'identity marker missing'
    [ "$(cat "$root/.project-identity")" = "$expected" ] || fail 'wrong project identity'
    [ -f "$root/index.html" ] && [ -f "$root/sw.js" ] && [ -f "$root/manifest.json" ] && [ -f "$root/assets/app.js" ] || fail 'EM Pocket runtime files missing'
    grep -Fq '<title>The EM Pocket' "$root/index.html" || fail 'index.html is not the EMPocket application'
    [ ! -e "$root/EDVC_Bilingual_Review.html" ] && [ ! -e "$root/EDVC_Mansour_Voice.mp4" ] || fail 'foreign application files detected'
}

check_local() {
    [ "$root" = '/Applications/XAMPP/xamppfiles/htdocs/EM-CPs' ] || fail 'not the canonical local checkout'
    top=$(git -C "$root" rev-parse --show-toplevel 2>/dev/null) || fail 'not a Git checkout'
    [ "$(CDPATH= cd -- "$top" && pwd -P)" = "$root" ] || fail 'not the repository root'
    [ "$(git -C "$root" remote)" = 'origin' ] || fail 'origin must be the only remote'
    fetch=$(git -C "$root" remote get-url --all origin) || fail 'origin fetch URL unavailable'
    push=$(git -C "$root" remote get-url --push --all origin) || fail 'origin push URL unavailable'
    valid_url "$fetch" || fail 'origin fetch URL is not the EMPocket repository'
    valid_url "$push" || fail 'origin push URL is not the EMPocket repository'
    check_content
}

case "${1:---local}" in
    --local) check_local ;;
    --content) check_content ;;
    --ci)
        [ "${GITHUB_REPOSITORY:-}" = "$expected" ] || fail 'unexpected GitHub repository'
        check_content
        ;;
    --push)
        [ "$#" -eq 3 ] || fail 'missing push target'
        [ "$2" = 'origin' ] && valid_url "$3" || fail 'push destination is not the sole EMPocket origin'
        check_local
        while read -r local_ref local_sha remote_ref remote_sha; do
            [ -n "$local_sha" ] || continue
            case "$local_ref" in '(delete)') fail 'ref deletions require explicit administrative review' ;; esac
            case "$remote_ref" in refs/heads/main|refs/heads/production) fail 'protected branch: use a reviewed GitHub pull request' ;; esac
            identity=$(git -C "$root" show "$local_sha:.project-identity" 2>/dev/null) || fail 'pushed commit has no project identity marker'
            [ "$identity" = "$expected" ] || fail 'pushed commit belongs to another project'
            for page in index.html; do
                git -C "$root" show "$local_sha:$page" 2>/dev/null | grep -Fq '<title>The EM Pocket' || fail 'pushed commit does not contain the EMPocket application'
            done
            for required in sw.js manifest.json assets/app.js; do
                git -C "$root" cat-file -e "$local_sha:$required" 2>/dev/null || fail 'pushed commit lacks EM Pocket runtime files'
            done
            for foreign in EDVC_Bilingual_Review.html EDVC_Mansour_Voice.mp4; do
                if git -C "$root" cat-file -e "$local_sha:$foreign" 2>/dev/null; then fail 'pushed commit contains foreign application files'; fi
            done
        done
        ;;
    *) fail 'unknown verification mode' ;;
esac
printf '%s\n' 'EMPocket identity check: PASS'
