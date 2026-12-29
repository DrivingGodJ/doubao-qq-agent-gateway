#!/bin/zsh
PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
LABEL="local.doubao.qq-agent-gateway.chat-hub"
PORT="13789"
USER_DOMAIN="gui/$(id -u)"

launchctl bootout "$USER_DOMAIN/$LABEL" >/dev/null 2>&1 || true
launchctl bootout "$USER_DOMAIN/local.doubao.qq-agent-gateway.qq-runtime" >/dev/null 2>&1 || true

pid=$(lsof -tiTCP:$PORT -sTCP:LISTEN)

if [ -z "$pid" ]; then
  echo "Doubao QQ Agent Gateway is not running."
  exit 0
fi

kill -TERM $pid
echo "Stopped Doubao QQ Agent Gateway on port $PORT."
