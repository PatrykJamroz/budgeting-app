#!/usr/bin/env bash
# Install (or reinstall) the launchd agent that copies the home PC's
# database backups to this Mac every morning. See pull-pc-backups.sh.
#
#   ./scripts/install-pull-backups-agent.sh
#
# To uninstall:
#   launchctl bootout gui/$(id -u)/com.pj.budgeting-pull-backups
#   rm ~/Library/LaunchAgents/com.pj.budgeting-pull-backups.plist
set -euo pipefail

LABEL="com.pj.budgeting-pull-backups"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="$HOME/Library/LaunchAgents/$LABEL.plist"

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/.budgeting-app/pc-backups"
cp "$SCRIPT_DIR/$LABEL.plist" "$DEST"

# Remove the old copy first, so a re-run picks up plist edits.
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$DEST"

echo "Installed $DEST (runs daily at 09:00)."
echo "Run it now:  launchctl kickstart gui/$(id -u)/$LABEL"
echo "Log:         ~/.budgeting-app/pc-backups/pull.log"
