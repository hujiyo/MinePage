#!/bin/sh
# 容器入口：先等数据库真的能连上，再交给 CMD。
#
# 为什么不在应用里重试：lib/db.js 连不上会直接 process.exit(1)（这是有意的，
# 免得半死不活地对外服务）。所以「等库」这件事放在进程外面做，
# 否则首次启动时 MySQL 刚初始化完、还没 ready，容器就会自己退出。
set -eu

echo "[entrypoint] 等待数据库 ${MYSQL_HOST:-db}:${MYSQL_PORT:-3306} ..."

tries=0
until node /app/deploy/wait-db.mjs; do
  tries=$((tries + 1))
  if [ "$tries" -ge 60 ]; then
    echo "[entrypoint] 数据库 120 秒内仍然连不上，放弃启动。" >&2
    echo "[entrypoint] 检查 docker compose logs db 看数据库是否正常。" >&2
    exit 1
  fi
  sleep 2
done

echo "[entrypoint] 数据库已就绪，启动应用。"
exec "$@"
