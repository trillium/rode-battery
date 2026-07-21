#!/usr/bin/env bash
# Remove the rode-battery launchd agent.
set -euo pipefail

LABEL="com.trillium.rode-battery"
PLIST_DST="$HOME/Library/LaunchAgents/$LABEL.plist"
UID_NUM="$(id -u)"

if launchctl print "gui/$UID_NUM/$LABEL" >/dev/null 2>&1; then
  echo "==> Booting out agent…"
  launchctl bootout "gui/$UID_NUM/$LABEL" 2>/dev/null || true
fi

if [[ -f "$PLIST_DST" ]]; then
  echo "==> Removing $PLIST_DST…"
  rm -f "$PLIST_DST"
fi

echo "==> Done. (Screen-Recording grant, if any, persists in System Settings — remove it there if desired.)"
