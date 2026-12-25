#!/bin/zsh
cd -- "${0:A:h}" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null || ! node -e 'process.exit(typeof JSON.rawJSON==="function" && typeof require("node:zlib").crc32==="function"?0:1)'; then
  echo "请安装 Node.js 22.15 或更新版本。也可以直接打开 HTML 文件离线编辑。"
  exit 1
fi
if [[ -f "COROS 表盘工坊.html" ]]; then
  exec node upload/server.mjs "COROS 表盘工坊.html" "$@"
else
  exec node upload/server.mjs "$@"
fi
