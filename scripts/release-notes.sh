#!/usr/bin/env bash
# Prints the CHANGELOG.md section of a release. Fails if the tag is not a
# semantic version with a leading "v", or if the changelog does not describe it.
#
# Usage: scripts/release-notes.sh <tag>
set -euo pipefail

tag=${1:?usage: $0 <tag>}
changelog=$(dirname "${BASH_SOURCE[0]}")/../CHANGELOG.md

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

number='(0|[1-9][0-9]*)'
[[ $tag =~ ^v$number\.$number\.$number(-[0-9A-Za-z.-]+)?$ ]] ||
  fail "'$tag' is not a version like v1.2.3"

# The section ends at the next version or at the link definitions.
notes=$(awk -v heading="## [${tag#v}] - " '
  index($0, heading) == 1 { found = 1; next }
  /^## / || /^\[[^]]+\]: / { found = 0 }
  found
' "$changelog")
[[ $notes == *[![:space:]]* ]] ||
  fail "CHANGELOG.md has no notes below a heading '## [${tag#v}] - <date>'"

echo "$notes"
