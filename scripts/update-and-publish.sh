#!/usr/bin/env bash
# Fetches the current zones, tests, and pushes. The push deploys the site.
# Runs on a personal computer because the DG CAA portal answers 403 to GitHub's servers.
set -euo pipefail
cd "$(dirname "$0")/.."

git pull --ff-only --quiet
node scripts/update.mjs
node --test > /dev/null
git add data
git diff --cached --quiet || git commit --quiet -m "Update zone data" -- data
git push --quiet
