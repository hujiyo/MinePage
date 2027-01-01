#!/usr/bin/env bash
# 从 .sql.gz 恢复数据库（会覆盖同名库里的数据，先想清楚）。
#   ./deploy/restore.sh backup-20261227-120000.sql.gz
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
[ -f .env ] || { echo "找不到 .env" >&2; exit 1; }

FILE="${1:-}"
[ -n "$FILE" ] && [ -f "$FILE" ] || { echo "用法：./deploy/restore.sh <备份文件.sql.gz>" >&2; exit 1; }

get_env() { grep -m1 "^$1=" .env | cut -d= -f2- | tr -d '\r'; }
DB="$(get_env MYSQL_DATABASE)"; DB="${DB:-minepage}"
ROOT_PW="$(get_env MYSQL_ROOT_PASSWORD)"

echo "准备把 $FILE 恢复到库 $DB（现有数据会被覆盖）。5 秒内 Ctrl+C 可取消。"
sleep 5

gunzip -c "$FILE" | docker compose exec -T -e MYSQL_PWD="$ROOT_PW" db \
  mysql -uroot --default-character-set=utf8mb4 "$DB"

echo "恢复完成。"
