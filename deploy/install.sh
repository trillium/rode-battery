#!/usr/bin/env bash
# Install the rode-battery launchd agent (RunAtLoad + KeepAlive).
#
# Steps:
#   1. Build the Swift capture binary (release).
#   2. Substitute placeholders into the plist and copy to LaunchAgents.
#   3. Bootstrap the agent for the current GUI session.
#
# NOTE: the Swift binary is the ONE Screen-Recording-permission target. On the
# first live capture macOS will prompt (or silently deny) — grant it under
# System Settings > Privacy & Security > Screen Recording. See README.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LABEL="com.trillium.rode-battery"
PLIST_SRC="$REPO/deploy/$LABEL.plist"
PLIST_DST="$HOME/Library/LaunchAgents/$LABEL.plist"
BUN="$(command -v bun)"

if [[ -z "$BUN" ]]; then
  echo "error: bun not found on PATH" >&2
  exit 1
fi

echo "==> Building Swift capture binary (release)…"
( cd "$REPO/capture" && swift build -c release )

echo "==> Ensuring state dir…"
mkdir -p "$REPO/state"

echo "==> Writing plist to $PLIST_DST…"
mkdir -p "$HOME/Library/LaunchAgents"
sed -e "s#__BUN__#$BUN#g" -e "s#__REPO__#$REPO#g" "$PLIST_SRC" > "$PLIST_DST"

# Bootout any prior instance, then bootstrap fresh (poll-until-gone avoids the
# bootout->bootstrap race that yields "Input/output error 5").
UID_NUM="$(id -u)"
if launchctl print "gui/$UID_NUM/$LABEL" >/dev/null 2>&1; then
  echo "==> Booting out existing agent…"
  launchctl bootout "gui/$UID_NUM/$LABEL" 2>/dev/null || true
  for _ in $(seq 1 20); do
    launchctl print "gui/$UID_NUM/$LABEL" >/dev/null 2>&1 || break
    sleep 0.25
  done
fi

echo "==> Bootstrapping agent…"
launchctl bootstrap "gui/$UID_NUM" "$PLIST_DST"
launchctl enable "gui/$UID_NUM/$LABEL"

echo "==> Done. Status:"
launchctl print "gui/$UID_NUM/$LABEL" 2>/dev/null | grep -E "state|pid" || true
echo
echo "Page: http://localhost:31337/rode-battery/"
echo "Logs: $REPO/state/rode-battery.{out,err}.log"
echo
echo "IMPORTANT: grant Screen Recording to the Swift binary on first live run:"
echo "  $REPO/capture/.build/release/rode-capture"
echo "  System Settings > Privacy & Security > Screen Recording"
