#!/bin/sh
# Copies the mounted checkout into the container, installs Linux dependencies and runs an eval
# script. The agents work only inside this container: nothing they do reaches the host.
set -eu

rsync -a --delete \
  --exclude node_modules --exclude .git --exclude .turbo --exclude .runtime --exclude dist \
  --exclude out --exclude .env \
  /src/ /work/

mkdir -p "$HOME/.claude" "$HOME/.local/share/opencode"
if [ -f /run/secrets/evals/claude-credentials.json ]; then
  cp /run/secrets/evals/claude-credentials.json "$HOME/.claude/.credentials.json"
  chmod 600 "$HOME/.claude/.credentials.json"
fi
# OpenCode imports a legacy auth.json into its own database when it first starts.
if [ -f /run/secrets/evals/opencode-auth.json ]; then
  cp /run/secrets/evals/opencode-auth.json "$HOME/.local/share/opencode/auth.json"
  chmod 600 "$HOME/.local/share/opencode/auth.json"
fi

cd /work
bun install --frozen-lockfile --ignore-scripts --filter @substrate/agent-evals >/tmp/install.log 2>&1 \
  || { cat /tmp/install.log; exit 1; }

# OpenCode builds its database and imports the sign-in on its first start. Do that once here:
# two harness processes that start together would race for it.
if [ -f "$HOME/.local/share/opencode/auth.json" ]; then
  opencode auth list >/dev/null 2>&1 || true
fi

mkdir -p /out && rm -rf /work/.runtime && mkdir -p /work/.runtime && ln -s /out /work/.runtime/evals
exec bun "$@"
