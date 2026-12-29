#!/bin/zsh
# Remove only this edition. The VM, Docker images and the account belong to the user.
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
container=0 volumes=0 appdata=0 app=0 keychain=0 yes=0 delay=0 dry=0
if (( $# == 0 )); then
  app=1
fi
while (( $# )); do
  case "$1" in
    --yes) yes=1 ;;
    --delay) shift; delay="$1" ;;
    --dry-run) dry=1 ;;
    --remove-container) container=1 ;;
    --remove-volumes) volumes=1; container=1 ;;
    --remove-app-data) appdata=1 ;;
    --remove-app) app=1 ;;
    --remove-keychain) keychain=1 ;;
    --keep-*) ;;
    *) echo "不支持此卸载选项 $1"; exit 2 ;;
  esac
  shift
done
[[ "$HOME" = /* && "$HOME" != / ]] || exit 2
echo "仅清理豆包版 QQ 网关。共享虚拟机、镜像和豆包登录状态会保留。"
echo "移除应用 $app  应用数据 $appdata  钥匙串 $keychain  QQ 容器 $container  持久卷 $volumes"
if (( !yes && !dry )); then
  read "answer?确认请输入 REMOVE > "
  [[ "$answer" = REMOVE ]] || exit 0
fi
if (( dry )); then exit 0; fi
sleep "$delay"
for suffix in login chat-hub qq-runtime; do
  label="local.doubao.qq-agent-gateway.$suffix"
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  if (( app )); then /bin/rm -f "$HOME/Library/LaunchAgents/$label.plist"; fi
done
if (( container )); then
  engine=(docker --context colima-snowluma)
  "${engine[@]}" info >/dev/null || { echo "请先启动共享虚拟机，或取消勾选容器和数据卷。"; exit 1; }
  name=snowluma-doubao
  if "${engine[@]}" container inspect "$name" >/dev/null 2>&1; then
    owner=$("${engine[@]}" container inspect -f '{{index .Config.Labels "local.doubao.qq-agent-gateway.owner"}}' "$name")
    [[ "$owner" = 1 ]] || { echo "容器归属不符，已停止。"; exit 1; }
    mounted=$("${engine[@]}" container inspect -f '{{range .Mounts}}{{println .Type .Name .Destination}}{{end}}' "$name" | /usr/bin/sed '/^$/d' | LC_ALL=C sort)
    expected=$(printf '%s\n' 'volume snowluma-doubao-data /app/data' 'volume snowluma-doubao-qq-config /app/.config' 'volume snowluma-doubao-qq-data /app/.local/share' | LC_ALL=C sort)
    [[ "$mounted" = "$expected" ]] || { echo "QQ 容器挂载与豆包版不符，已停止。"; exit 1; }
    "${engine[@]}" rm -f "$name"
  fi
  if (( volumes )); then
    for volume in snowluma-doubao-data snowluma-doubao-qq-data snowluma-doubao-qq-config; do
      if "${engine[@]}" volume inspect "$volume" >/dev/null 2>&1; then
        owner=$("${engine[@]}" volume inspect -f '{{index .Labels "local.doubao.qq-agent-gateway.owner"}}' "$volume")
        [[ "$owner" = 1 ]] || { echo "数据卷归属不符，已停止。"; exit 1; }
        "${engine[@]}" volume rm "$volume"
      fi
    done
  fi
fi
if (( appdata )); then
  /bin/rm -rf "$HOME/Library/Application Support/DoubaoQQGateway" "$HOME/Library/Caches/local.doubao.qq-agent-gateway"
fi
if (( keychain )); then
  for i in {1..20}; do
    /usr/bin/security delete-generic-password -s "Doubao QQ Gateway" 2>/dev/null || break
  done
fi
if (( app )); then
  /bin/rm -f "$HOME/Library/Preferences/local.doubao.qq-agent-gateway.plist"
  /bin/rm -rf "$HOME/.doubao-qq-gateway" "/Applications/DoubaoQQGateway.app"
fi
echo "豆包版网关清理完成。"
