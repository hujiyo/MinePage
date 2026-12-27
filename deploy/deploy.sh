#!/usr/bin/env bash
# MinePage 一键启动（Linux / macOS）
#
#   用法：./deploy/deploy.sh          # 生成 .env（首次）→ 起容器 → 等健康 → 打印地址
#         ./deploy/deploy.sh down     # 停止
#         ./deploy/deploy.sh reset    # 停止并删除数据卷（会清空数据库！）
#         ./deploy/deploy.sh logs     # 跟随应用日志
#
# 做的事只有三件：准备 .env、拉起 compose、确认真的能访问。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ENV_FILE="$ROOT/.env"
TEMPLATE="$ROOT/deploy/env.example"

# ---------------------------------------------------------------- 工具函数
say()  { printf '\033[1;36m[deploy]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[deploy]\033[0m %s\n' "$*"; }
die()  { printf '\033[1;31m[deploy]\033[0m %s\n' "$*" >&2; exit 1; }

rand_hex() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 16
  else
    head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

compose() {
  if docker compose version >/dev/null 2>&1; then
    docker compose "$@"
  elif command -v docker-compose >/dev/null 2>&1; then
    docker-compose "$@"
  else
    die "找不到 docker compose。请装 Docker Desktop 或 Docker Engine + compose 插件。"
  fi
}

env_get() {
  # 从 .env 里取一个键的值（去掉 CRLF）
  grep -m1 "^$1=" "$ENV_FILE" 2>/dev/null | cut -d= -f2- | tr -d '\r' || true
}

# ---------------------------------------------------------------- 前置检查
command -v docker >/dev/null 2>&1 || {
  cat >&2 <<'EOF'
[deploy] 没有检测到 Docker。
         Windows/macOS：装 Docker Desktop（https://www.docker.com/products/docker-desktop/），
                        装完启动它，等鲸鱼图标变绿再跑一次。
         Linux：curl -fsSL https://get.docker.com | sh
EOF
  exit 1
}
docker info >/dev/null 2>&1 || die "Docker 没在运行（或当前用户没有权限访问 docker 组）。"

# ---------------------------------------------------------------- 子命令
CMD="${1:-up}"
case "$CMD" in
  down)
    compose down
    say "已停止。数据还在卷里，下次 up 会接着用。"
    exit 0
    ;;
  reset)
    warn "这会删除数据库卷里的全部数据！5 秒内 Ctrl+C 可取消。"
    sleep 5
    compose down -v
    say "已停止并清空数据卷。"
    exit 0
    ;;
  logs)
    compose logs -f app
    exit 0
    ;;
  up|"") ;;
  *) die "未知参数：$CMD（可选 up / down / reset / logs）" ;;
esac

# ---------------------------------------------------------------- 1. 准备 .env
if [ ! -f "$ENV_FILE" ]; then
  [ -f "$TEMPLATE" ] || die "缺少 deploy/env.example，无法生成 .env。"
  cp "$TEMPLATE" "$ENV_FILE"
  say "已生成 .env（随机口令）"
fi

# 模板里还留着 CHANGE_ME 的项，逐个换成随机值（只在空位上生成，已有的不动）
# MODEL_SECRET / ADMIN_PASSWORD 允许用环境变量预先指定（出包时会用到：
# 演示库里的模型 key 是用固定 secret 加密的，随机生成会解不开）
generated_model_secret=0
for key in MYSQL_ROOT_PASSWORD MYSQL_PASSWORD ADMIN_PASSWORD MODEL_SECRET; do
  if grep -q "^$key=CHANGE_ME" "$ENV_FILE"; then
    value="$(rand_hex)"
    case "$key" in
      MODEL_SECRET)
        if [ -n "${MODEL_SECRET:-}" ]; then value="$MODEL_SECRET"; else generated_model_secret=1; fi
        ;;
      ADMIN_PASSWORD) if [ -n "${ADMIN_PASSWORD:-}" ]; then value="$ADMIN_PASSWORD"; fi ;;
    esac
    # 用 | 当分隔符，随机串里不会出现它
    sed -i.bak "s|^$key=CHANGE_ME.*|$key=$value|" "$ENV_FILE" && rm -f "$ENV_FILE.bak"
    say "生成 $key"
  fi
done

# 演示数据里的模型 key 是用「出包时那把 MODEL_SECRET」加密的。
# 如果这里随机生成了一把，库里的 key 必然解不开 —— 提前说清楚，别等到答辩现场才发现。
if [ "$generated_model_secret" = "1" ] && ls "$ROOT"/deploy/initdb/*.sql* >/dev/null 2>&1; then
  warn "检测到演示数据，但 .env 里的 MODEL_SECRET 是随机生成的。"
  warn "库里的模型 key 将解不开（agent 会提示没有 API Key）。"
  warn "正确用法：出包时把配套的 MODEL_SECRET 一起写进 .env，或删掉 deploy/initdb/*.sql.gz 用空库。"
fi
chmod 600 "$ENV_FILE" 2>/dev/null || true

# 宿主 3000 端口被占用时：APP_PORT=13000 ./deploy/deploy.sh
if [ -n "${APP_PORT:-}" ] && [ "${APP_PORT}" != "$(env_get APP_PORT)" ]; then
  sed -i.bak "s|^APP_PORT=.*|APP_PORT=${APP_PORT}|" "$ENV_FILE" && rm -f "$ENV_FILE.bak"
  say "使用 APP_PORT=$APP_PORT"
fi

APP_PORT="$(env_get APP_PORT)"; APP_PORT="${APP_PORT:-3000}"
IMAGE_TAG="$(env_get IMAGE_TAG)"; IMAGE_TAG="${IMAGE_TAG:-dev}"

# ---------------------------------------------------------------- 2. 起容器
# 离线包：同目录下有镜像 tar 就先 load，省掉联网构建
for tar in "$ROOT"/minepage-image*.tar.gz "$ROOT"/deploy/minepage-image*.tar.gz; do
  [ -f "$tar" ] || continue
  if ! docker image inspect "minepage:$IMAGE_TAG" >/dev/null 2>&1; then
    say "从 $tar 载入镜像（离线包，不用联网）"
    docker load -i "$tar"
  fi
  break
done

if docker image inspect "minepage:$IMAGE_TAG" >/dev/null 2>&1 && [ -z "${FORCE_BUILD:-}" ]; then
  say "使用已有镜像 minepage:$IMAGE_TAG"
  compose up -d --no-build
else
  say "构建镜像（首次约 1-3 分钟，需要联网拉依赖）"
  compose up -d --build
fi

# ---------------------------------------------------------------- 3. 等健康
say "等待服务就绪（首次启动要建表 + 导入演示数据，约 1-2 分钟）"
healthy=0
for _ in $(seq 1 120); do
  if command -v curl >/dev/null 2>&1; then
    if curl -fsS -m 3 "http://127.0.0.1:${APP_PORT}/healthz" >/dev/null 2>&1; then
      healthy=1; break
    fi
  else
    if compose exec -T app node deploy/healthcheck.mjs >/dev/null 2>&1; then
      healthy=1; break
    fi
  fi
  sleep 2
done

if [ "$healthy" -ne 1 ]; then
  warn "4 分钟内没等到健康状态，最后 60 行日志如下："
  compose logs --tail 60 app || true
  die "启动失败。上面就是原因（最常见：端口被占用 / 数据库口令不对）。"
fi

# ---------------------------------------------------------------- 4. 汇报
ADMIN_USER="$(env_get ADMIN_USERNAME)"; ADMIN_USER="${ADMIN_USER:-admin}"
ADMIN_PASS="$(env_get ADMIN_PASSWORD)"

cat <<EOF

  MinePage 已经跑起来了：

    网址      http://localhost:${APP_PORT}
    管理后台  http://localhost:${APP_PORT}/admin
    管理员    ${ADMIN_USER} / ${ADMIN_PASS}

  常用命令：
    ./deploy/deploy.sh logs    看日志（没配 SMTP 时，注册验证码打印在这里）
    ./deploy/deploy.sh down    停止（数据保留）
    ./deploy/deploy.sh reset   停止并清空数据

EOF
