#!/usr/bin/env bash
# Read-only audit: gathers the facts needed to check the website against the npm `latest`
# release of the app. It changes nothing in the repo; downloads go to <repo>/.tmp/site-audit/.
# Requires: git, npm, jq, curl, gh (authenticated). Optional: ffprobe (video duration and size).
set -euo pipefail
# sort and join must collate the same way.
export LC_ALL=C

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
GRAY='\033[0;90m'
NC='\033[0m'

run() {
  printf >&2 "${GRAY}$(pwd) >${NC} "
  printf >&2 "${YELLOW}"
  printf >&2 "%q " "$@"
  printf >&2 "${NC}\n"

  # `|| { ... }` keeps the command's real exit code (`if ! cmd` would report 0).
  "$@" || {
    local exit_code=$?
    echo -e >&2 "${RED}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    echo -e >&2 "${RED}[ERROR]${NC} Command failed with exit code ${exit_code}: ${YELLOW}$1${NC}"
    echo -e >&2 "${RED}        Full command:${NC} $*"
    echo -e >&2 "${RED}        Working dir:${NC} $(pwd)"
    echo -e >&2 "${RED}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${NC}"
    return $exit_code
  }
}

die() { echo -e >&2 "${RED}[ERROR]${NC} $*"; exit 1; }
section() { printf '\n== %s ==\n' "$*"; }

APP_REPO='kapantzak/job-applications-tracker'
NPM_PKG='job-applications-tracker'

for tool in git npm jq gh curl; do
  command -v "$tool" >/dev/null || die "$tool is not on PATH"
done

# Resolve the repo root from the script location (it may be reached through .claude/skills).
SCRIPT_DIR=$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
ROOT=$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel)
[[ -d "$ROOT" && ${#ROOT} -ge 10 && "$ROOT" =~ ^/[^/]+/[^/]+/[^/]+(/.*)?$ ]] || die "unsafe repo root: $ROOT"
SITE_TS="$ROOT/src/content/site.ts"
[[ -f "$SITE_TS" ]] || die "not the website repo: $SITE_TS is missing"

OUT="$ROOT/.tmp/site-audit"
mkdir -p "$ROOT/.tmp"
mkdir -p "$OUT"
OUT=$(cd -P -- "$OUT" && pwd -P)
[[ "$OUT" == "$ROOT/.tmp/site-audit" ]] || die "unexpected output dir: $OUT"

# ---------------------------------------------------------------------------
section "Versions"

# The site's fact baseline is recorded once, in the header comment of site.ts ("tag vX.Y.Z").
BASE_TAG=$(grep -m1 -oE 'tag v[0-9]+\.[0-9]+\.[0-9]+' "$SITE_TS" | cut -d' ' -f2 || true)
[[ -n "$BASE_TAG" ]] || die "no 'tag vX.Y.Z' baseline in the header comment of $SITE_TS"
BASE_VERSION=${BASE_TAG#v}

LATEST=$(run npm view "$NPM_PKG" version)
TARGET_TAG="v$LATEST"
run gh api "repos/$APP_REPO/git/ref/tags/$TARGET_TAG" --silent \
  || die "npm latest is $LATEST but the app repo has no tag $TARGET_TAG"
DEFAULT_BRANCH=$(run gh api "repos/$APP_REPO" --jq .default_branch)

echo "Site baseline (site.ts):   $BASE_TAG"
echo "npm latest (target):       $TARGET_TAG"
echo "App default branch:        $DEFAULT_BRANCH"
if [[ "$BASE_TAG" == "$TARGET_TAG" ]]; then
  echo "Baseline equals npm latest: released facts are current; media checks below still run."
fi

# Release tags sit on release branches, so GitHub's three-dot compare diffs from an older merge
# base and lists changes both refs already share. File changes come from a direct tree diff instead.
tree_sha() { run gh api "repos/$APP_REPO/commits/$1" --jq .commit.tree.sha; }
tree_files() { # <ref> <dest>: one "path<TAB>blob sha" line per file
  local tree
  tree=$(tree_sha "$1")
  run gh api "repos/$APP_REPO/git/trees/$tree?recursive=1" \
    --jq 'if .truncated then error("tree listing truncated") else .tree[] | select(.type == "blob") | "\(.path)\t\(.sha)" end' \
    | sort > "$2"
}
changed_files() { # <old listing> <new listing>: "status<TAB>path" lines
  join -t $'\t' -a1 -a2 -e MISSING -o 0,1.2,2.2 "$1" "$2" \
    | awk -F'\t' '$2 == "MISSING" { print "added\t" $1; next }
                  $3 == "MISSING" { print "removed\t" $1; next }
                  $2 != $3        { print "modified\t" $1 }'
}
commit_subjects() { # <from> <to>: commits reachable from <to> but not <from>, newest last
  run gh api "repos/$APP_REPO/compare/$1...$2" \
    --jq '"Commits: \(.ahead_by) (listed: \(.commits | length))", (.commits[] | "  \(.sha[0:7]) \(.commit.message | split("\n")[0])")'
}

# ---------------------------------------------------------------------------
section "Released changes $BASE_TAG -> $TARGET_TAG"

tree_files "$TARGET_TAG" "$OUT/tree-$TARGET_TAG.txt"
if [[ "$BASE_TAG" != "$TARGET_TAG" ]]; then
  commit_subjects "$BASE_TAG" "$TARGET_TAG"
  tree_files "$BASE_TAG" "$OUT/tree-$BASE_TAG.txt"
  changed_files "$OUT/tree-$BASE_TAG.txt" "$OUT/tree-$TARGET_TAG.txt" > "$OUT/released-files.txt"
  echo "Changed files: $(wc -l < "$OUT/released-files.txt" | tr -d ' ') (full list: $OUT/released-files.txt)"
  echo "Docs, README and package changes:"
  grep -E $'\t(README\\.md|package\\.json|docs/(images|video)/)' "$OUT/released-files.txt" | sed 's/^/  /' || echo "  (none)"
fi

# ---------------------------------------------------------------------------
section "Unreleased on $DEFAULT_BRANCH after $TARGET_TAG (stays off the site)"

if [[ "$(tree_sha "$TARGET_TAG")" == "$(tree_sha "$DEFAULT_BRANCH")" ]]; then
  echo "None: $DEFAULT_BRANCH has the same files as $TARGET_TAG."
else
  commit_subjects "$TARGET_TAG" "$DEFAULT_BRANCH"
  tree_files "$DEFAULT_BRANCH" "$OUT/tree-$DEFAULT_BRANCH.txt"
  changed_files "$OUT/tree-$TARGET_TAG.txt" "$OUT/tree-$DEFAULT_BRANCH.txt" | sed 's/^/  /'
fi

# ---------------------------------------------------------------------------
section "README and package.json"

fetch_raw() { # <path> <ref> <dest>
  # gh api corrupts binary bodies, so download from the file's raw URL (the repo is public).
  local url
  url=$(run gh api "repos/$APP_REPO/contents/$1?ref=$2" --jq .download_url)
  run curl -fsSL -o "$3" "$url"
}

fetch_raw README.md "$TARGET_TAG" "$OUT/README-$TARGET_TAG.md"
fetch_raw package.json "$TARGET_TAG" "$OUT/package-$TARGET_TAG.json"
echo "README at target: $OUT/README-$TARGET_TAG.md"
if [[ "$BASE_TAG" != "$TARGET_TAG" ]]; then
  fetch_raw README.md "$BASE_TAG" "$OUT/README-$BASE_TAG.md"
  fetch_raw package.json "$BASE_TAG" "$OUT/package-$BASE_TAG.json"
  diff -u "$OUT/README-$BASE_TAG.md" "$OUT/README-$TARGET_TAG.md" > "$OUT/README.diff" || true
  echo "README diff: +$(grep -c '^+[^+]' "$OUT/README.diff" || true) / -$(grep -c '^-[^-]' "$OUT/README.diff" || true) lines ($OUT/README.diff)"
  echo "engines/bin at $BASE_TAG:   $(jq -c '{engines, bin}' "$OUT/package-$BASE_TAG.json")"
fi
echo "engines/bin at $TARGET_TAG: $(jq -c '{engines, bin}' "$OUT/package-$TARGET_TAG.json")"

# ---------------------------------------------------------------------------
section "Media (site copy vs app docs/video at $TARGET_TAG)"

MEDIA_STALE=0
check_media() { # <site path> <app path>
  local local_sha remote_sha dest
  local_sha=$(git -C "$ROOT" hash-object "$ROOT/$1")
  remote_sha=$(run gh api "repos/$APP_REPO/contents/$2?ref=$TARGET_TAG" --jq .sha)
  if [[ "$local_sha" == "$remote_sha" ]]; then
    echo -e "${GREEN}MATCH${NC}   $1 == app $2"
    return
  fi
  MEDIA_STALE=1
  dest="$OUT/$TARGET_TAG-$(basename "$2")"
  fetch_raw "$2" "$TARGET_TAG" "$dest"
  echo -e "${YELLOW}DIFFERS${NC} $1 != app $2 (target copy: $dest)"
  echo "        file: $(file -b "$dest")"
  if [[ "$dest" == *.mp4 ]] && command -v ffprobe >/dev/null; then
    for f in "$ROOT/$1" "$dest"; do
      echo "        $(ffprobe -v error -select_streams v:0 -show_entries stream=width,height:format=duration -of csv=p=0 "$f" | tr '\n' ' ') <- $f"
    done
  fi
}
check_media public/media/demo.mp4 docs/video/demo.mp4
check_media public/media/demo-poster.png docs/video/demo-poster.png

if [[ "$(git -C "$ROOT" hash-object "$ROOT/marketing/demo.mp4")" == "$(git -C "$ROOT" hash-object "$ROOT/public/media/demo.mp4")" ]]; then
  echo -e "${GREEN}MATCH${NC}   marketing/demo.mp4 == public/media/demo.mp4"
else
  echo -e "${YELLOW}DIFFERS${NC} marketing/demo.mp4 != public/media/demo.mp4 (marketing kit not regenerated)"
fi

# ---------------------------------------------------------------------------
section "References to $BASE_VERSION in this repo (excluding docs/superpowers history)"

(cd "$ROOT" && grep -rnF "$BASE_VERSION" src scripts tests marketing/README.md) || echo "(none)"

# ---------------------------------------------------------------------------
section "Not checked by this script"
echo "- Whether page copy, the journey mock, captions or marketing crops still match the app: read them."
echo "- App UI changes that the README does not mention: read the commit list above."
[[ $MEDIA_STALE -eq 1 ]] && echo "- A new recording needs new cover frame times and crops in scripts/marketing/render.mjs."
exit 0
