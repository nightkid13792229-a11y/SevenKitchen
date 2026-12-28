#!/usr/bin/env bash
#
# 上传微信体验版（唯一入口，2026-10-31；2026-12-28 切换为 miniprogram-ci 静默上传）
#
# 为什么要有这个脚本：
#   体验版对一个 AppID 只有一个包，谁最后上传谁生效。以前直接跑
#   `cli upload`，构建用的是"当前工作区"的代码 —— 如果那个工作区不在
#   main 上（比如停在某个功能分支），传上去的包就会缺别人的改动，
#   顾客端会莫名其妙变回旧页面。
#
# 这个脚本保证四件事：
#   1. 永远从 origin/main 构建（不管当前在哪个分支、工作区干不干净）；
#   2. 同一时间只允许一个上传（防止两个会话撞包）；
#   3. 版本号自动递增并记录（能看到线上这一版对应哪个提交）；
#   4. 默认走官方 miniprogram-ci 后台静默上传，不打开微信开发者工具桌面端。
#
# 用法：
#   bash scripts/upload-trial.sh "这次改了什么"
#   bash scripts/upload-trial.sh --devtools "强制走微信开发者工具 CLI 上传"
#
# 环境变量（可选）：
#   WECHAT_CI_PRIVATE_KEY  上传密钥路径（默认 ~/.sevenkitchen/private.<appid>.key）
#   WECHAT_CI_ROBOT        CI 机器人编号 1-30（默认 1）
#   UPLOAD_MODE            ci（默认，静默上传）| devtools（旧版开发者工具 CLI）
#
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CLI="/Applications/wechatwebdevtools.app/Contents/MacOS/cli"
COLLAB_LIB="$REPO_ROOT/scripts/lib/collab.sh"
if [ ! -f "$COLLAB_LIB" ]; then
  echo "✗ 缺少协作库：${COLLAB_LIB}（请先把多会话门禁合并到 main）" >&2
  exit 1
fi
# shellcheck source=lib/collab.sh
source "$COLLAB_LIB"

MAIN_WT="$(collab_main_worktree)"
if [ -z "$MAIN_WT" ]; then
  echo "✗ 找不到主工作区；请在仓库内执行" >&2
  exit 1
fi
STATE_FILE="$MAIN_WT/.wechat-trial-state"
LEGACY_STATE="$REPO_ROOT/.wechat-trial-state"
if [ ! -f "$STATE_FILE" ] && [ -f "$LEGACY_STATE" ]; then
  cp -p "$LEGACY_STATE" "$STATE_FILE"
fi

UPLOAD_MODE="${UPLOAD_MODE:-ci}"
DESC=""
while [ $# -gt 0 ]; do
  case "$1" in
    --devtools)
      UPLOAD_MODE="devtools"
      shift
      ;;
    --ci)
      UPLOAD_MODE="ci"
      shift
      ;;
    -h|--help)
      sed -n '2,25p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    --)
      shift
      DESC="$*"
      break
      ;;
    -*)
      echo "✗ 未知参数：$1（支持 --ci / --devtools / -h）" >&2
      exit 1
      ;;
    *)
      if [ -z "$DESC" ]; then
        DESC="$1"
      else
        DESC="${DESC} $1"
      fi
      shift
      ;;
  esac
done
DESC="${DESC:-小程序更新}"

LOCK_TOKEN=""
TODAY="$(date '+%Y.%m.%d')"
ROBOT="${WECHAT_CI_ROBOT:-1}"

info() { printf '\033[0;34mℹ %s\033[0m\n' "$1"; }
ok()   { printf '\033[0;32m✓ %s\033[0m\n' "$1"; }
fail() { printf '\033[0;31m✗ %s\033[0m\n' "$1" >&2; }

find_miniprogram_ci() {
  if command -v miniprogram-ci >/dev/null 2>&1; then
    command -v miniprogram-ci
    return 0
  fi
  local candidate
  for candidate in \
    "$HOME/.npm-global/bin/miniprogram-ci" \
    "/usr/local/bin/miniprogram-ci" \
    "/opt/homebrew/bin/miniprogram-ci"; do
    if [ -x "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  local npm_prefix
  npm_prefix="$(npm prefix -g 2>/dev/null || true)"
  if [ -n "$npm_prefix" ] && [ -x "$npm_prefix/bin/miniprogram-ci" ]; then
    printf '%s\n' "$npm_prefix/bin/miniprogram-ci"
    return 0
  fi
  return 1
}

CI_BIN=""
if [ "$UPLOAD_MODE" = "ci" ]; then
  CI_BIN="$(find_miniprogram_ci || true)"
  if [ -z "$CI_BIN" ]; then
    fail "找不到 miniprogram-ci（静默上传工具）"
    fail "安装命令：npm install -g miniprogram-ci"
    fail "或临时改用开发者工具上传：bash scripts/upload-trial.sh --devtools \"$DESC\""
    exit 1
  fi
elif [ "$UPLOAD_MODE" = "devtools" ]; then
  if [ ! -x "$CLI" ]; then
    fail "找不到微信开发者工具命令行：$CLI"
    exit 1
  fi
else
  fail "不支持的 UPLOAD_MODE：$UPLOAD_MODE（仅支持 ci 或 devtools）"
  exit 1
fi

# ---- 1. 互斥门禁：同一时间只允许一个上传（跨工位共用）----
LEGACY_LOCK="$REPO_ROOT/.wechat-trial.lock"
if [ ! -d "$LEGACY_LOCK" ] && [ -n "${MAIN_WT:-}" ] && [ "$MAIN_WT" != "$REPO_ROOT" ]; then
  LEGACY_LOCK="$MAIN_WT/.wechat-trial.lock"
fi
if [ -d "$LEGACY_LOCK" ]; then
  fail "发现旧版本地锁目录：$LEGACY_LOCK"
  fail "确认没有上传在进行后，删除这个目录再重试"
  exit 1
fi
LOCK_TOKEN="$(collab_lock_acquire upload-trial "体验版上传：$DESC" 1800 0)" || {
  fail "另一个上传正在进行（看门禁：bash scripts/gate.sh status）"
  exit 1
}
LOCK_DIR_ABS="$(collab_lock_dir upload-trial)"

BUILD_ROOT=""
UPLOAD_LOG=""
cleanup() {
  if [ -n "$UPLOAD_LOG" ] && [ -f "$UPLOAD_LOG" ]; then
    rm -f "$UPLOAD_LOG" >/dev/null 2>&1 || true
  fi
  if [ -n "$BUILD_ROOT" ] && [ -d "$BUILD_ROOT" ]; then
    git -C "$REPO_ROOT" worktree remove "$BUILD_ROOT" --force >/dev/null 2>&1 || true
  fi
  if [ -n "$LOCK_TOKEN" ] && [ -n "${LOCK_DIR_ABS:-}" ]; then
    collab_lock_release_at "$LOCK_DIR_ABS" "$LOCK_TOKEN" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

# ---- 2. 从 origin/main 构建 ----
info "拉取 origin/main..."
git -C "$REPO_ROOT" fetch origin main
DEPLOY_COMMIT="$(git -C "$REPO_ROOT" rev-parse origin/main)"
ok "构建提交：${DEPLOY_COMMIT:0:8} $(git -C "$REPO_ROOT" log -1 --format=%s origin/main)"

BUILD_ROOT="$(mktemp -d)"
info "在干净目录里构建（与当前工作区无关）..."
git -C "$REPO_ROOT" worktree add --quiet --detach "$BUILD_ROOT" "$DEPLOY_COMMIT"

APPID="$(node -e 'const c=require(process.argv[1]); console.log(c.appid || "");' "$BUILD_ROOT/miniapp/project.config.json" 2>/dev/null || true)"
APPID="${APPID:-wx92924e25093f8f18}"

PRIVATE_KEY_PATH="${WECHAT_CI_PRIVATE_KEY:-$HOME/.sevenkitchen/private.${APPID}.key}"
if [ "$UPLOAD_MODE" = "ci" ] && [ ! -r "$PRIVATE_KEY_PATH" ]; then
  fail "找不到或无法读取小程序代码上传密钥：$PRIVATE_KEY_PATH"
  fail "请从微信公众平台（开发管理 → 开发设置 → 小程序代码上传）下载密钥并放到上述路径"
  fail "或临时改用开发者工具上传：bash scripts/upload-trial.sh --devtools \"$DESC\""
  exit 1
fi

MINIAPP_NM="$REPO_ROOT/miniapp/node_modules"
if [ ! -d "$MINIAPP_NM" ] && [ -d "$MAIN_WT/miniapp/node_modules" ]; then
  MINIAPP_NM="$MAIN_WT/miniapp/node_modules"
fi
if [ ! -d "$MINIAPP_NM" ]; then
  fail "找不到 miniapp/node_modules，请先在 miniapp 目录安装依赖"
  exit 1
fi
ln -sfn "$MINIAPP_NM" "$BUILD_ROOT/miniapp/node_modules"

( cd "$BUILD_ROOT/miniapp" && npm run build:mp-weixin >/dev/null 2>&1 )

if [ ! -f "$BUILD_ROOT/miniapp/dist/build/mp-weixin/app.json" ]; then
  fail "构建产物缺失：app.json"
  exit 1
fi
rm -f "$BUILD_ROOT/miniapp/node_modules"
ok "构建完成"

# ---- 3. 同步产物到当前工作区（供需要时本地查看/开发者工具兜底）----
mkdir -p "$REPO_ROOT/miniapp/dist/build"
rm -rf "$REPO_ROOT/miniapp/dist/build/mp-weixin"
cp -R "$BUILD_ROOT/miniapp/dist/build/mp-weixin" "$REPO_ROOT/miniapp/dist/build/mp-weixin"
ok "产物已就位：miniapp/dist/build/mp-weixin"

# ---- 4. 版本号：日期 + 当天序号 ----
SEQ=1
if [ -f "$STATE_FILE" ]; then
  PREV_DATE="$(awk '{print $1}' "$STATE_FILE")"
  PREV_SEQ="$(awk '{print $2}' "$STATE_FILE")"
  if [ "$PREV_DATE" = "$TODAY" ] && [ -n "$PREV_SEQ" ]; then
    SEQ=$((PREV_SEQ + 1))
  fi
fi
VERSION="${TODAY}.${SEQ}"

# ---- 5. 上传（失败重试一次）----
UPLOAD_LOG="$(mktemp)"

upload_once_ci() {
  "$CI_BIN" upload \
    --pp "$BUILD_ROOT/miniapp" \
    --pkp "$PRIVATE_KEY_PATH" \
    --appid "$APPID" \
    --uv "$VERSION" \
    --ud "$DESC" \
    -r "$ROBOT" \
    --use-project-config \
    --locales zh >"$UPLOAD_LOG" 2>&1
}

# 旧版开发者工具 CLI（显式 --devtools 时使用）
# 先把输出收进文件再判断：直接管道给 grep -q 会提前关闭管道，
# 让开发者工具进程收到 SIGPIPE，反而把成功当失败。
upload_once_devtools() {
  "$CLI" upload --project "$REPO_ROOT/miniapp" \
    --version "$VERSION" --desc "$DESC" --lang zh >"$UPLOAD_LOG" 2>&1 || true
  grep -q "✔ upload" "$UPLOAD_LOG"
}

upload_once() {
  if [ "$UPLOAD_MODE" = "ci" ]; then
    upload_once_ci
  else
    upload_once_devtools
  fi
}

if [ "$UPLOAD_MODE" = "ci" ]; then
  info "静默上传体验版 ${VERSION}（miniprogram-ci / 机器人 ${ROBOT}，不打开开发者工具）..."
else
  info "上传体验版 ${VERSION}（微信开发者工具 CLI）..."
fi

if ! upload_once; then
  if [ "$UPLOAD_MODE" = "ci" ] && grep -q "invalid ip:" "$UPLOAD_LOG"; then
    BAD_IP="$(grep -oE 'invalid ip: [0-9.]+' "$UPLOAD_LOG" | head -1 | awk '{print $3}')"
    fail "上传被微信 IP 白名单拦截（当前公网 IP：${BAD_IP:-未知}）"
    fail "请到微信公众平台「开发管理 → 开发设置 → 小程序代码上传」关闭 IP 白名单，或将 ${BAD_IP:-当前 IP} 加入白名单后重试"
    exit 1
  fi
  info "第一次没成功，重试一次..."
  sleep 3
  if ! upload_once; then
    tail -25 "$UPLOAD_LOG" >&2
    fail "上传失败，请看上面的输出"
    exit 1
  fi
fi

echo "$TODAY $SEQ $DEPLOY_COMMIT $(date '+%F %T')" > "$STATE_FILE"
ok "体验版 ${VERSION} 上传成功（模式：${UPLOAD_MODE}）"
ok "对应提交：${DEPLOY_COMMIT:0:8}"
ok "记录：$STATE_FILE"
