#!/usr/bin/env bash
# Stop-hook: block end-of-turn until the four god-files are under
# their LOC targets. Targets are stored next to this script in
# `loc-targets.txt` (one `path:limit` per line). Exit 2 with a
# stderr message blocks the stop and feeds the message back to the
# main agent as "why you must continue."
#
# Escape valve: if the file `.claude/loc-target-disable` exists at
# the repo root, the hook becomes a no-op (exit 0). Create that
# file (or just `rm` the targets file) to release.
#
# Hook input: a JSON object on stdin with `stop_hook_active` flag
# that's true when Claude is already running because of a previous
# Stop block. We don't disable on that — the user wants strict
# continuation — but we surface it so the agent sees how many laps
# it's done.

set -euo pipefail

# Repo root = two dirs above this script (.claude/hooks/X → repo/).
HOOK_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HOOK_DIR/../.." && pwd)"

# Escape valve.
if [ -f "$REPO_ROOT/.claude/loc-target-disable" ]; then
    exit 0
fi

TARGETS_FILE="$HOOK_DIR/loc-targets.txt"
if [ ! -f "$TARGETS_FILE" ]; then
    exit 0
fi

# Read stdin (JSON). We don't strictly need it but reading drains
# the pipe so Claude doesn't think we hung.
PAYLOAD="$(cat || true)"
STOP_HOOK_ACTIVE="false"
if echo "$PAYLOAD" | grep -q '"stop_hook_active":\s*true'; then
    STOP_HOOK_ACTIVE="true"
fi

over=()
under=()
while IFS=':' read -r path limit; do
    # Skip blank / comment lines.
    [ -z "$path" ] && continue
    [[ "$path" =~ ^# ]] && continue
    full="$REPO_ROOT/$path"
    if [ ! -f "$full" ]; then
        # Missing file — don't block on it; user can edit the
        # targets file if a file got renamed.
        continue
    fi
    actual=$(wc -l < "$full" | tr -d ' ')
    if [ "$actual" -gt "$limit" ]; then
        over+=("  $path  $actual / $limit  (need to shed $((actual - limit)))")
    else
        under+=("  $path  $actual / $limit  ✓")
    fi
done < "$TARGETS_FILE"

if [ ${#over[@]} -eq 0 ]; then
    # All targets met. Allow stop. Print to stderr so the user sees
    # it in the transcript (exit 0 = no continuation).
    {
        echo "[loc-target hook] all 4 god-files under target — work complete."
        for line in "${under[@]}"; do echo "$line"; done
    } >&2
    exit 0
fi

# Block stop with a continuation message in stderr.
{
    echo "[loc-target hook] you committed to shrinking these files; not done yet."
    echo ""
    echo "Files OVER target:"
    for line in "${over[@]}"; do echo "$line"; done
    if [ ${#under[@]} -gt 0 ]; then
        echo ""
        echo "Files UNDER target:"
        for line in "${under[@]}"; do echo "$line"; done
    fi
    echo ""
    echo "Continue extracting cohesive modules from the over-target files."
    echo "Escape valve if genuinely stuck: 'touch .claude/loc-target-disable'."
    if [ "$STOP_HOOK_ACTIVE" = "true" ]; then
        echo ""
        echo "(stop_hook_active=true — this is a continuation lap. Pace yourself; commit each extraction; don't try to swallow a giant refactor in one turn.)"
    fi
} >&2
exit 2
