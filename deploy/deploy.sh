#!/usr/bin/env bash
# Pull-based deploy for the self-hosted PC. Cron runs this every few minutes.
#
# If origin/$DEPLOY_BRANCH has new commits, this script fast-forwards the
# checkout, installs dependencies, runs migrations, rebuilds the frontend and
# restarts both services. If nothing changed, it exits at once.
#
# It never discards work: when the checkout has uncommitted changes to tracked
# files, or is on another branch, it logs that and skips the deploy.
#
# Run it by hand with FORCE=1 to rebuild without a new commit.
set -euo pipefail

REPO="${REPO:-$HOME/dev/budgeting-app}"
DEPLOY_BRANCH="${DEPLOY_BRANCH:-main}"
FORCE="${FORCE:-0}"

export VOLTA_HOME="$HOME/.volta"
export PATH="$VOLTA_HOME/bin:$PATH"
# systemctl --user needs these when cron starts the script.
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"

log() { echo "$(date '+%F %T') $*"; }

cd "$REPO"

branch="$(git branch --show-current)"
if [ "$branch" != "$DEPLOY_BRANCH" ]; then
    log "skip: checkout is on '$branch', not '$DEPLOY_BRANCH'"
    exit 0
fi
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    log "skip: uncommitted changes in $REPO"
    exit 0
fi

git fetch --quiet origin "$DEPLOY_BRANCH"
local_rev="$(git rev-parse HEAD)"
remote_rev="$(git rev-parse "origin/$DEPLOY_BRANCH")"
if [ "$local_rev" = "$remote_rev" ] && [ "$FORCE" != "1" ]; then
    exit 0
fi

log "deploy: ${local_rev:0:7} -> ${remote_rev:0:7}"
git merge --ff-only --quiet "origin/$DEPLOY_BRANCH"

log "backend: install and migrate"
cd "$REPO/backend"
venv/bin/pip install --quiet -r requirements.txt gunicorn
venv/bin/python manage.py migrate --noinput

log "frontend: install and build"
cd "$REPO/frontend"
pnpm install --frozen-lockfile --silent
pnpm build >/dev/null

# Install changed service files, so a change in deploy/ reaches the PC.
unit_dir="$HOME/.config/systemd/user"
mkdir -p "$unit_dir"
units_changed=0
for unit in "$REPO"/deploy/*.service; do
    if ! cmp -s "$unit" "$unit_dir/$(basename "$unit")"; then
        install -m 644 "$unit" "$unit_dir/"
        units_changed=1
        log "installed $(basename "$unit")"
    fi
done
if [ "$units_changed" = "1" ]; then
    systemctl --user daemon-reload
fi

log "restart services"
systemctl --user restart budgeting-backend.service budgeting-frontend.service

# Update the copy of this script that cron runs. install writes a new file,
# and this shell keeps reading the old one, so the swap is safe mid-run.
self_copy="$HOME/.budgeting-app/deploy/deploy.sh"
if ! cmp -s "$REPO/deploy/deploy.sh" "$self_copy"; then
    install -m 755 "$REPO/deploy/deploy.sh" "$self_copy"
    log "installed new deploy.sh"
fi

log "done: $(git -C "$REPO" log --oneline -1)"
