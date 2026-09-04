#!/bin/sh
# enforce-no-coauthor.sh — tracked counterpart of .git/hooks/commit-msg.
# Owner rule: no Co-authored-by attribution trailers in this repo.
# (History already rewritten; the untracked .git/hooks/commit-msg guard does
# not survive clone, so this tracked script is the enforceable copy.)
#
# Usage:
#   sh scripts/enforce-no-coauthor.sh [commit-msg-file] [log-range]
#   - commit-msg-file: path to a commit message file (commit-msg hook mode;
#     when installed as .git/hooks/commit-msg, git passes this arg).
#   - log-range: git revision range for CI/range mode
#     (e.g. origin/master..HEAD). Scans `git log --format=%B <range>`.
#   - no args: scans the last commit body (`git log -1 --format=%B`).
# Any case-insensitive `^co-authored-by:` hit prints the offending lines and
# exits non-zero.
#
# Wiring: `npm run check:attribution` (runs via `pretest`, hence in CI's
# `npm test` path — no new deps). Local hook install (optional):
#   ln -sf ../../scripts/enforce-no-coauthor.sh .git/hooks/commit-msg
set -eu

fail=0
report_hit() {
  echo "enforce-no-coauthor: Co-authored-by trailers are forbidden in this repo." >&2
  echo "$1" >&2
  fail=1
}

# 1) Commit-message file mode (commit-msg / staged-message counterpart).
if [ "${1:-}" != "" ] && [ -f "${1:-}" ]; then
  if grep -i -q "^co-authored-by:" "$1"; then
    report_hit "$(grep -i "^co-authored-by:" "$1")"
  fi
  shift || true
fi

# 2) Range mode (CI new-commit scan) or last-commit mode (PLAN default).
if [ "${1:-}" != "" ]; then
  bodies="$(git log --format=%B "$1")"
  label="range $1"
else
  bodies="$(git log -1 --format=%B)"
  label="last commit"
fi

if printf '%s\n' "$bodies" | grep -i -q "^co-authored-by:"; then
  report_hit "$(printf '%s\n' "$bodies" | grep -i "^co-authored-by:") ($label)"
fi

exit "$fail"
