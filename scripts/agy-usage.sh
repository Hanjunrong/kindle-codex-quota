#!/usr/bin/env bash
# 非交互读取 Antigravity 的 5 小时 / 周额度。
#
#   ./scripts/agy-usage.sh                 # 人类可读表格
#   ./scripts/agy-usage.sh --json --pretty # 结构化 JSON
#   ./scripts/agy-usage.sh --mode text     # 只走 agy -p "/usage" 文本解析
#
# 真正的解析逻辑在 scripts/agy-usage.py；这里只负责找到 python3 并转交参数。
# 退出码见 `./scripts/agy-usage.sh --help`（0 成功 / 3 没有 agy / 4 超时 / 5 未登录 / 6 格式变动）。

set -u

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

find_python() {
  local candidate
  if [ -n "${PYTHON:-}" ]; then
    printf '%s\n' "$PYTHON"
    return 0
  fi
  for candidate in python3 /opt/homebrew/bin/python3 /usr/local/bin/python3 /usr/bin/python3; do
    if command -v "$candidate" >/dev/null 2>&1; then
      command -v "$candidate"
      return 0
    fi
  done
  return 1
}

PYTHON_BIN="$(find_python)" || {
  echo "错误：需要 python3 才能运行 agy-usage（或用 PYTHON=/path/to/python3 指定）" >&2
  exit 2
}

exec "$PYTHON_BIN" "$HERE/agy-usage.py" "$@"
