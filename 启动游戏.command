#!/bin/zsh
set -e
cd "$(dirname "$0")"
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
export HOST=127.0.0.1
export PORT="${PORT:-3789}"
url="http://127.0.0.1:$PORT"
if ! command -v node >/dev/null 2>&1 || ! node -e 'process.exit(Number(process.versions.node.split(".")[0])>=24?0:1)'; then
  echo "请先安装 Node.js 24 或以上版本。 https://nodejs.org/"
  read -r '?按回车退出'
  exit 1
fi
health=$(curl -fsS --max-time 1 "$url/api/health" 2>/dev/null || true)
if [[ "$health" == *'"game":"yugong"'* ]]; then
  if [[ "$health" != *'"gm":true'* || "$health" != *'"accounts":true'* ]]; then
    echo "端口 $PORT 正由其他版本的服务使用，请先在原终端按 Control+C 保存退出。"
    read -r '?按回车退出'
    exit 1
  fi
  open "$url"
  exit 0
fi
if [[ ! -f runtime/local.cjs || ! -f runtime/desktop/index.html || ! -f dist/index.html ]]; then
  npm ci
  npm run build
fi
node runtime/local.cjs &
server_pid=$!
trap 'kill -TERM "$server_pid" 2>/dev/null || true' EXIT
for n in {1..80}; do
  if ! kill -0 "$server_pid" 2>/dev/null; then
    echo "服务未启动，请检查端口 $PORT 是否已占用。"
    read -r '?按回车退出'
    exit 1
  fi
  if curl -fsS --max-time 1 "$url/api/health" 2>/dev/null | grep -q '"game":"yugong"'; then
    echo "存档在本目录的 data 文件夹中。按 Control+C 保存并停止。"
    open "$url"
    break
  fi
  sleep .15
done
wait "$server_pid"
