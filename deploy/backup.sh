#!/usr/bin/env bash
# 备份数据库到一个 .sql.gz（在宿主上执行，不需要进容器）。
#   ./deploy/backup.sh            # 自动命名
#   ./deploy/backup.sh my.sql.gz  # 指定文件名
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
[ -f .env ] || { echo "找不到 .env，先在项目根目录跑一次 deploy/deploy.sh" >&2; exit 1; }

get_env() { grep -m1 "^$1=" .env | cut -d= -f2- | tr -d '\r'; }

DB="$(get_env MYSQL_DATABASE)"; DB="${DB:-minepage}"
ROOT_PW="$(get_env MYSQL_ROOT_PASSWORD)"
OUT="${1:-backup-$(date +%Y%m%d-%H%M%S).sql.gz}"

echo "正在备份 $DB -> $OUT ..."
docker compose exec -T -e MYSQL_PWD="$ROOT_PW" db \
  mysqldump -uroot --single-transaction --no-tablespaces --default-character-set=utf8mb4 "$DB" \
  | gzip > "$OUT"

echo "完成：$OUT（$(du -h "$OUT" | cut -f1)）"
