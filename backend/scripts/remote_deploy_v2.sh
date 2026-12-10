#!/usr/bin/env bash
# Remote Deployment Script (Artifact Deploy)
# Builds backend dist locally and uploads it to production.
# The production server must not run Nest/TypeScript builds.

set -euo pipefail

# ============================================================================
# Configuration
# ============================================================================
SERVER_HOST="1.14.3.2"
SERVER_USER="root"
SERVER_PROJECT_PATH="/opt/sevenkitchen/SevenKitchen/backend"
SSH_KEY_PATH="$HOME/.ssh/claude_deploy"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
BUILD_ROOT=""
BUILD_BACKEND_DIR=""
DIST_DIR=""
DEPLOY_COMMIT=""
LOCK_TOKEN=""
DEPLOY_STATE_FILE=""
SK_FORCE_DEPLOY=0
SK_SKIP_DEPLOY=0

# Export configuration for ssh-helper
export SERVER_HOST
export SERVER_USER
export SSH_KEY_PATH

# ============================================================================
# Colors and Helper Functions
# ============================================================================
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BLUE='\033[0;34m'
NC='\033[0m'

info() { echo -e "${BLUE}ℹ ${1}${NC}"; }
ok() { echo -e "${GREEN}✓ ${1}${NC}"; }
warn() { echo -e "${YELLOW}⚠ ${1}${NC}"; }
fail() { echo -e "${RED}✗ ${1}${NC}"; }

cleanup() {
  if [ -n "${BUILD_ROOT:-}" ] && [ -d "$BUILD_ROOT" ]; then
    rm -rf "$BUILD_ROOT"
  fi
  if [ -n "${LOCK_TOKEN:-}" ] && [ -n "${LOCK_DIR_ABS:-}" ] && declare -F collab_lock_release_at >/dev/null 2>&1; then
    collab_lock_release_at "$LOCK_DIR_ABS" "$LOCK_TOKEN" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

# ============================================================================
# Load SSH Helper Functions
# ============================================================================
SSH_HELPER_SCRIPT="$SCRIPT_DIR/ssh-helper.sh"

if [ ! -f "$SSH_HELPER_SCRIPT" ]; then
  fail "SSH helper script not found: $SSH_HELPER_SCRIPT"
  exit 1
fi

# Source the SSH helper to get its functions
source "$SSH_HELPER_SCRIPT"

# ============================================================================
# 多会话门禁：同一时间只允许一个后端部署；记录上次部署的提交
# ============================================================================
COLLAB_LIB="$REPO_ROOT/scripts/lib/collab.sh"
if [ ! -f "$COLLAB_LIB" ]; then
  fail "缺少协作库：${COLLAB_LIB}（请先把多会话门禁合并到 main）"
  exit 1
fi
# shellcheck source=../../scripts/lib/collab.sh
source "$COLLAB_LIB"

for _arg in "$@"; do
  [ "$_arg" = "--force" ] && SK_FORCE_DEPLOY=1
done

LOCK_TOKEN="$(collab_lock_acquire deploy-backend "后端部署" 3600 0)" || {
  fail "另一个后端部署正在进行（看门禁：bash scripts/gate.sh status）"
  exit 1
}
LOCK_DIR_ABS="$(collab_lock_dir deploy-backend)"
DEPLOY_STATE_FILE="$(collab_state_dir)/deploy-state/backend"

# ============================================================================
# Deployment Functions (Business Logic)
# ============================================================================

build_artifact_locally() {
  info "Step 1: Building backend artifact locally from origin/main..."
  echo ""

  if ! command -v git >/dev/null 2>&1; then
    fail "git is required for deployment"
    exit 1
  fi

  if ! command -v npm >/dev/null 2>&1; then
    fail "npm is required for local build"
    exit 1
  fi

  info "Fetching origin/main..."
  git -C "$REPO_ROOT" fetch origin main
  DEPLOY_COMMIT="$(git -C "$REPO_ROOT" rev-parse origin/main)"
  ok "Deploy commit: ${DEPLOY_COMMIT}"

  # 自上次部署以来 backend/ 没改动 → 跳过，避免无意义重置/重启（--force 可强制）
  if [ "$SK_FORCE_DEPLOY" -ne 1 ] && [ -f "$DEPLOY_STATE_FILE" ]; then
    local last_deploy_commit
    last_deploy_commit="$(awk 'NR==1{print $1}' "$DEPLOY_STATE_FILE")"
    if [ -n "$last_deploy_commit" ] \
       && git -C "$REPO_ROOT" merge-base --is-ancestor "$last_deploy_commit" "$DEPLOY_COMMIT" 2>/dev/null \
       && git -C "$REPO_ROOT" diff --quiet "$last_deploy_commit..$DEPLOY_COMMIT" -- backend/ docs/knowledge-base/source-layer; then
      ok "backend 自上次部署（${last_deploy_commit:0:8}）以来没有改动，跳过部署"
      info "需要强制部署请加 --force"
      SK_SKIP_DEPLOY=1
      return 0
    fi
  fi

  BUILD_ROOT="$(mktemp -d)"
  BUILD_BACKEND_DIR="$BUILD_ROOT/backend"
  DIST_DIR="$BUILD_BACKEND_DIR/dist"

  info "Creating clean local build workspace..."
  git -C "$REPO_ROOT" archive "$DEPLOY_COMMIT" | tar -x -C "$BUILD_ROOT"

  cd "$BUILD_BACKEND_DIR"

  info "Installing local build dependencies..."
  npm ci

  info "Running local backend build..."
  npm run build

  if [ ! -f "$DIST_DIR/src/main.js" ]; then
    fail "Build artifact missing: $DIST_DIR/src/main.js"
    exit 1
  fi

  ok "Local artifact is ready: $DIST_DIR"
  echo ""
}

validate_remote_access() {
  info "Step 2: Validating SSH connection..."
  if ! validate_ssh_connection; then
    fail "SSH connection validation failed"
    exit 1
  fi
  echo ""
}

prepare_remote_runtime() {
  info "Step 3: Preparing production runtime without building..."
  echo ""

  ssh_exec_multiline <<'ENDSSH'
set -euo pipefail

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BLUE='\033[0;34m'
NC='\033[0m'

info() { echo -e "${BLUE}ℹ ${1}${NC}"; }
ok() { echo -e "${GREEN}✓ ${1}${NC}"; }
warn() { echo -e "${YELLOW}⚠ ${1}${NC}"; }
fail() { echo -e "${RED}✗ ${1}${NC}"; }

echo "=========================================="
echo "Remote Runtime Preparation"
echo "=========================================="
echo ""

cd "/opt/sevenkitchen/SevenKitchen/backend"
ok "Current directory: $(pwd)"
echo ""

info "Resetting production source to origin/main..."
MAX_RETRIES=3
RETRY_COUNT=0
while [ $RETRY_COUNT -lt $MAX_RETRIES ]; do
  if git fetch origin main; then
    git reset --hard origin/main
    ok "Code reset to $(git rev-parse --short HEAD)"
    break
  else
    RETRY_COUNT=$((RETRY_COUNT + 1))
    if [ $RETRY_COUNT -lt $MAX_RETRIES ]; then
      warn "Git fetch failed (attempt $RETRY_COUNT/$MAX_RETRIES), retrying in 5 seconds..."
      sleep 5
    else
      fail "Failed to fetch code after $MAX_RETRIES attempts"
      exit 1
    fi
  fi
done
echo ""

info "Checking Prisma schema and migration history..."
bash scripts/check_migration_history.sh
ok "Schema and migrations are in sync"
echo ""

info "Verifying environment variables..."
bash scripts/verify_env.sh
ok "Environment variables verified"
echo ""

if [ -f .env ]; then
  set -a
  source .env
  set +a
  info "Loaded environment variables from .env"
fi
echo ""

info "Ensuring pnpm is available..."
if ! command -v pnpm >/dev/null 2>&1; then
  info "pnpm not found, enabling corepack..."
  if command -v corepack >/dev/null 2>&1; then
    sudo corepack enable || {
      warn "Failed to enable corepack with sudo, trying without..."
      corepack enable || fail "Failed to enable corepack"
    }
    corepack prepare pnpm@latest --activate
    ok "pnpm installed via corepack"
  else
    fail "corepack not found. Please install Node.js 18+ or install pnpm manually"
    exit 1
  fi
else
  ok "pnpm is available: $(pnpm --version)"
fi
echo ""

info "Installing/updating runtime dependencies..."
NEEDS_INSTALL=false
# 2026-10-28 事故：package.json 只加了两个审计脚本（依赖没变），
# 但旧逻辑按 mtime 判断，触发了一次完整 pnpm install，把 1.9G 的服务器拖垮。
# 现在只认 pnpm-lock.yaml 的内容哈希：依赖没变就不装。
LOCK_HASH="$(sha256sum pnpm-lock.yaml | awk '{print $1}')"
INSTALLED_LOCK_HASH="$(cat node_modules/.pnpm-lock.sha256 2>/dev/null || true)"
if [ ! -d node_modules ] || [ "$LOCK_HASH" != "$INSTALLED_LOCK_HASH" ]; then
  NEEDS_INSTALL=true
fi

if [ "$NEEDS_INSTALL" = true ]; then
  AVAILABLE_KB="$(df -Pk / | awk 'NR==2{print $4}')"
  if [ "${AVAILABLE_KB:-0}" -lt 2097152 ]; then
    fail "Not enough disk for pnpm install: need at least 2GB free, have $(( ${AVAILABLE_KB:-0} / 1024 ))MB"
    exit 1
  fi
  AVAILABLE_MB="$(awk '/MemAvailable/{print int($2/1024)}' /proc/meminfo)"
  if [ "${AVAILABLE_MB:-0}" -lt 512 ]; then
    fail "Not enough memory for pnpm install: need at least 512MB available, have ${AVAILABLE_MB:-0}MB"
    exit 1
  fi
  pnpm install --frozen-lockfile --prod=false
  sha256sum pnpm-lock.yaml | awk '{print $1}' > node_modules/.pnpm-lock.sha256
  ok "Dependencies installed"
else
  ok "Dependencies are up to date"
fi
echo ""

if [ -z "${DATABASE_URL:-}" ]; then
  warn "DATABASE_URL not set, skipping Prisma Client generation and migrations"
else
  info "Generating Prisma Client..."
  pnpm prisma generate
  ok "Prisma Client generated"
  echo ""

  info "Applying database migrations..."
  pnpm prisma migrate deploy
  ok "Database migrations applied"
  echo ""

  # 知识库原文层（2026-11-02）：把解析产物灌进库。
  # 数据在 docs/knowledge-base/ 下，生产是稀疏检出，缺了就先拉下来。
  if [ -f scripts/import-knowledge-source-layer.ts ]; then
    if [ ! -d ../docs/knowledge-base/source-layer ]; then
      info "Fetching knowledge source data (sparse checkout)..."
      git sparse-checkout add docs/knowledge-base >/dev/null 2>&1 || true
      git checkout HEAD -- docs/knowledge-base >/dev/null 2>&1 || true
    fi
    if [ -d ../docs/knowledge-base/source-layer ]; then
      info "Importing knowledge source layer (idempotent)..."
      if pnpm ts-node -r tsconfig-paths/register scripts/import-knowledge-source-layer.ts; then
        ok "Knowledge source layer imported"
      else
        warn "Knowledge source layer import failed (non-blocking)"
      fi
    else
      warn "Knowledge source data missing, skipped import"
    fi
    echo ""
  fi

  # 营养库覆盖率门禁（2026-10-28）：低于基线就不部署，避免"数据坏了照常上线"。
  if [ -f scripts/audit-nutrition-coverage.ts ]; then
    info "Checking nutrition coverage baseline (read-only)..."
    if pnpm ts-node -r tsconfig-paths/register scripts/audit-nutrition-coverage.ts --assert; then
      ok "Nutrition coverage baseline passed"
    else
      fail "Nutrition coverage below baseline — aborting deploy"
      exit 1
    fi
    echo ""
  else
    warn "Coverage audit script not found — skipping gate"
  fi

  # ==========================================================================
  # 选项字典的初始内容（2026-10-16 加）
  #
  # ⚠️ 为什么必须在这里跑，而不是靠服务启动时自动补齐：
  #   · **枚举类**的集（订单状态、定制目标）服务启动时会自动补齐 —— 那一套是防
  #     "加了枚举忘了配中文"，不依赖部署。
  #   · **数据类**的集（售后类型、交付物、活动量、餐数）**没有任何自动补齐**：
  #     它们是运营内容，刻意不放在启动逻辑里（运营故意清空某个集时，
  #     重启一次就被塞回来，他会以为系统在跟他作对）。
  #
  # 于是这些内容**只能靠部署时 seed**。2026-10-16 实测踩到：
  # 部署过三次都没跑过 seed，生产上四个数据类选项集**全是 0 条** ——
  # 顾客打开售后页没有任何类型可选，根本提交不了。
  #
  # 幂等：只补**空的**集，已有内容一行不动（运营改过的以数据库为准）。
  # ==========================================================================
  info "Seeding option dictionaries (idempotent)..."
  if pnpm ts-node -r tsconfig-paths/register prisma/seed-platform-options.ts --apply; then
    ok "Option dictionaries seeded"
  else
    # 不 fail：seed 失败不该拦住整个部署（服务本身还能跑，只是少几个下拉选项）
    warn "Option dictionary seeding failed — 服务照常部署，但后台下拉可能是空的"
  fi

  # 需求分类节点词典（2026-10-26；2026-12-10 改为仅空库初始化）：
  # 已有分类/节点时直接跳过，避免把运营在后台删掉的节点重新补回。
  # 不 fail：词典没灌进去只影响"按需求分类"页面为空，不影响服务启动。
  info "Seeding recipe taxonomy nodes (empty-db only)..."
  if pnpm ts-node -r tsconfig-paths/register prisma/seed-recipe-taxonomy.ts --apply; then
    ok "Recipe taxonomy check finished"
  else
    warn "Recipe taxonomy seeding failed — 服务照常部署，但需求分类树可能是空的"
  fi
fi
echo ""

mkdir -p dist
ok "Remote runtime is ready for artifact upload"
ENDSSH
}

upload_artifact() {
  info "Step 4: Uploading local dist artifact to production..."
  echo ""

  if ! command -v rsync >/dev/null 2>&1; then
    fail "rsync is required for artifact upload"
    exit 1
  fi

  local rsync_ssh
  rsync_ssh="ssh -i $SSH_KEY_PATH -o ConnectTimeout=10 -o StrictHostKeyChecking=no"

  rsync -az --delete -e "$rsync_ssh" "$DIST_DIR/" "$SERVER_USER@$SERVER_HOST:$SERVER_PROJECT_PATH/dist/"
  ok "Uploaded artifact to $SERVER_PROJECT_PATH/dist/"
  echo ""
}

restart_and_verify_remote() {
  info "Step 5: Restarting service and verifying health..."
  echo ""

  ssh_exec_multiline <<'ENDSSH'
set -euo pipefail

GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
BLUE='\033[0;34m'
NC='\033[0m'

info() { echo -e "${BLUE}ℹ ${1}${NC}"; }
ok() { echo -e "${GREEN}✓ ${1}${NC}"; }
warn() { echo -e "${YELLOW}⚠ ${1}${NC}"; }
fail() { echo -e "${RED}✗ ${1}${NC}"; }

echo "=========================================="
echo "Remote Restart and Verification"
echo "=========================================="
echo ""

cd "/opt/sevenkitchen/SevenKitchen/backend"

if [ ! -f dist/src/main.js ]; then
  fail "Uploaded artifact is missing dist/src/main.js"
  exit 1
fi
ok "Uploaded artifact found"
echo ""

if [ -f .env ]; then
  set -a
  source .env
  set +a
  info "Loaded environment variables from .env"
fi
echo ""

if ! systemctl list-unit-files sevenkitchen-backend.service >/dev/null 2>&1 && [ ! -f /etc/systemd/system/sevenkitchen-backend.service ]; then
  fail "Systemd service sevenkitchen-backend is not installed"
  exit 1
fi

info "Restarting sevenkitchen-backend..."
sudo systemctl restart sevenkitchen-backend

info "Waiting for service to start..."
sleep 3

if systemctl is-active --quiet sevenkitchen-backend; then
  ok "Service restarted and running"
else
  fail "Service failed to start"
  sudo systemctl status sevenkitchen-backend --no-pager
  exit 1
fi
echo ""

sudo systemctl status sevenkitchen-backend --no-pager | sed -n '1,15p'
echo ""

info "Running health check..."
HEALTH_PORT="${PORT:-3000}"
MAX_RETRIES=5
RETRY_COUNT=0

while [ $RETRY_COUNT -lt $MAX_RETRIES ]; do
  if curl -sf "http://127.0.0.1:$HEALTH_PORT/api/v1/health" >/dev/null 2>&1; then
    ok "Health check passed"
    break
  else
    RETRY_COUNT=$((RETRY_COUNT + 1))
    if [ $RETRY_COUNT -lt $MAX_RETRIES ]; then
      info "Health check failed (attempt $RETRY_COUNT/$MAX_RETRIES), retrying in 2 seconds..."
      sleep 2
    else
      fail "Health check failed after $MAX_RETRIES attempts"
      sudo journalctl -u sevenkitchen-backend -n 50 --no-pager
      exit 1
    fi
  fi
done
echo ""

info "Running post-deployment verification..."
if [ -f scripts/post_deploy_verify.sh ]; then
  if bash scripts/post_deploy_verify.sh; then
    ok "Post-deployment verification passed"
  else
    warn "Post-deployment verification had issues (see output above)"
  fi
else
  warn "Post-deployment verification script not found, skipping"
fi
echo ""

ok "Remote verification completed"
ENDSSH
}

# deploy_to_production - Main deployment logic
deploy_to_production() {
  echo "=========================================="
  echo "SevenKitchen Artifact Deployment"
  echo "=========================================="
  echo ""
  info "Server: ${SERVER_USER}@${SERVER_HOST}"
  info "Project path: ${SERVER_PROJECT_PATH}"
  info "Deploy ref: origin/main"
  echo ""

  build_artifact_locally

  if [ "$SK_SKIP_DEPLOY" -eq 1 ]; then
    echo ""
    ok "本次没有需要部署的后端改动"
    exit 0
  fi

  validate_remote_access
  prepare_remote_runtime
  upload_artifact
  restart_and_verify_remote

  printf '%s %s\n' "$DEPLOY_COMMIT" "$(date '+%F %T')" > "$DEPLOY_STATE_FILE"
  ok "部署记录：${DEPLOY_STATE_FILE}（${DEPLOY_COMMIT:0:8}）"

  echo ""
  echo "=========================================="
  ok "Artifact deployment completed!"
  echo "=========================================="
  echo ""
  info "Next steps:"
  echo "  1. Check service status:"
  echo "     ssh -i $SSH_KEY_PATH $SERVER_USER@$SERVER_HOST 'systemctl status sevenkitchen-backend'"
  echo ""
  echo "  2. View logs:"
  echo "     ssh -i $SSH_KEY_PATH $SERVER_USER@$SERVER_HOST 'journalctl -u sevenkitchen-backend -f'"
  echo ""
  echo "  3. Test health endpoint:"
  echo "     curl http://$SERVER_HOST:3000/api/v1/health"
  echo ""
}

# ============================================================================
# Main Execution
# ============================================================================
deploy_to_production
exit $?
