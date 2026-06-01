#!/usr/bin/env bash
# Deploy SwayTrace to quilton.
#
# Build locally (the remote doesn't need the TS toolchain), rsync the
# bundle + server source + assets, run npm install on the remote, then
# pm2 reload the app. Idempotent.
#
# Bootstrap on quilton (one-time per host — already done on the live
# host; documented here for the next box):
#
#   1. Install pm2 globally:
#        ssh quilton 'sudo npm install -g pm2'
#
#   2. Create the app dir:
#        ssh quilton 'mkdir -p ~/code/swaytrace/logs'
#
#   3. First deploy (this script does `pm2 startOrReload` for you):
#        npm run deploy
#
#   4. Persist across reboot:
#        ssh quilton 'pm2 save'
#        ssh quilton 'sudo env PATH=$PATH:/usr/bin pm2 startup systemd -u max --hp /home/max'
#
#   5. nginx — point cars.puhoy.net at :3001. Live config saved at
#      scripts/deploy/nginx-cars.puhoy.net.conf; copy to
#      /etc/nginx/sites-available/cars.puhoy.net then:
#        ssh quilton 'sudo nginx -t && sudo systemctl reload nginx'
#
#   6. TLS — get a real cert (don't share matrix.puhoy.net's):
#        ssh quilton 'sudo certbot --nginx -d cars.puhoy.net \
#          --non-interactive --agree-tos -m max@puhoy.net'
#
# After bootstrap, `npm run deploy` is enough.

set -euo pipefail

HOST="${SWAYTRACE_DEPLOY_HOST:-quilton}"
REMOTE_DIR="${SWAYTRACE_DEPLOY_DIR:-/home/max/code/swaytrace}"
APP_NAME="${SWAYTRACE_DEPLOY_APP:-swaytrace}"
PORT_HINT="${SWAYTRACE_DEPLOY_PORT:-3001}"

step() { printf "\033[1;34m==>\033[0m %s\n" "$*"; }
warn() { printf "\033[1;33m!!\033[0m %s\n" "$*" >&2; }
die()  { printf "\033[1;31mxx\033[0m %s\n" "$*" >&2; exit 1; }

command -v rsync >/dev/null || die "rsync not installed locally"
command -v ssh   >/dev/null || die "ssh not installed locally"

if ! ssh -o ConnectTimeout=10 -o BatchMode=yes "$HOST" true 2>/dev/null; then
    die "cannot ssh $HOST — fix your ssh config or set SWAYTRACE_DEPLOY_HOST"
fi

step "building production bundle"
npm run build:prod

step "ensuring remote dirs"
ssh "$HOST" "mkdir -p $REMOTE_DIR/{dist,src/assets,src/server,logs}"

step "syncing artifacts to $HOST:$REMOTE_DIR"
# Static bundle (everything webpack emits).
rsync -az --delete dist/ "$HOST:$REMOTE_DIR/dist/"

# Server entry + server-side source (ts-node compiles at runtime).
rsync -az server.ts "$HOST:$REMOTE_DIR/server.ts"
rsync -az --delete src/server/ "$HOST:$REMOTE_DIR/src/server/"
rsync -az src/assets/player.proto "$HOST:$REMOTE_DIR/src/assets/player.proto"

# Dependency + TS config so `npm install` builds the right tree and
# ts-node finds its strict + commonjs settings.
rsync -az package.json "$HOST:$REMOTE_DIR/package.json"
if [ -f package-lock.json ]; then
    rsync -az package-lock.json "$HOST:$REMOTE_DIR/package-lock.json"
fi
rsync -az tsconfig.json "$HOST:$REMOTE_DIR/tsconfig.json"

# pm2 spec (the deploy-time process declaration).
rsync -az scripts/deploy/ecosystem.config.js "$REMOTE_DIR/ecosystem.config.js" 2>/dev/null \
    || rsync -az scripts/deploy/ecosystem.config.js "$HOST:$REMOTE_DIR/ecosystem.config.js"

step "installing deps on remote (includes ts-node devDep for the runtime)"
ssh "$HOST" "cd $REMOTE_DIR && npm install --no-audit --no-fund"

step "ensuring pm2 is installed"
if ! ssh "$HOST" "command -v pm2 >/dev/null"; then
    warn "pm2 not on PATH for user. Run the bootstrap commented at the top of this script, then re-run."
    die "missing pm2"
fi

step "starting or reloading pm2 app '$APP_NAME'"
# `startOrReload` is idempotent — starts on first run, hot-reloads on
# subsequent runs. Cluster mode would need `instances`, single-instance
# is fine for a hobby server.
ssh "$HOST" "cd $REMOTE_DIR && pm2 startOrReload ecosystem.config.js --update-env"

step "smoke test"
sleep 2
if ssh "$HOST" "curl -sf http://127.0.0.1:$PORT_HINT/healthz" >/dev/null; then
    printf "\033[1;32mok\033[0m  /healthz responding on :$PORT_HINT\n"
else
    warn "/healthz on :$PORT_HINT did not respond — check 'ssh $HOST pm2 logs $APP_NAME --lines 50'"
fi

step "done"
ssh "$HOST" "pm2 list" 2>/dev/null || true
