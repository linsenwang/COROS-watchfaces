#!/bin/zsh
cd -- "${0:A:h}" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then
  echo "请先安装 Node.js 22.15 或以上版本，再打开表盘工坊。"
  exit 1
fi
exec node server.mjs "$@"
