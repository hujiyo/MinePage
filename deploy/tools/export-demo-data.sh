#!/usr/bin/env bash
# 从「生产库」导出一个小体积演示库（打包用）。
#
# 产出：一个 .sql.gz，里面是「表结构 + 少量用户/站点/站点文件 + 一条模型配置」，
# 不含会话、聊天记录、思维链、附件、点赞评论等一切活动数据。
# 这份文件会被 MySQL 容器在「数据卷为空」时自动导入（见 docker-compose.yml）。
#
# 必须在能直连 MySQL 的机器上跑（本项目就是那台服务器），需要 root/sudo。
# 用法：见 deploy/tools/README.md；关键输入用环境变量传：
#   SRC=mysite          # 源库名，默认 minepage
#   OUT=/tmp/demo.sql.gz
#   DEMO_LOCKED_HASH   # 演示用户统一口令哈希（谁都登不上）
#   DEMO_ACCOUNT_HASH  # demo 账号口令哈希
#   MODEL_KEY_CIPHER   # 模型 key 的密文（v1:...）
#   MODEL_ID / MODEL_LABEL / MODEL_BASE_URL
set -euo pipefail

SRC="${SRC:-minepage}"
OUT="${OUT:-/tmp/minepage-demo.sql.gz}"
SCRATCH="${SCRATCH:-mp_demo_export}"

: "${DEMO_LOCKED_HASH:?需要 DEMO_LOCKED_HASH}"
: "${DEMO_ACCOUNT_HASH:?需要 DEMO_ACCOUNT_HASH}"
: "${MODEL_KEY_CIPHER:?需要 MODEL_KEY_CIPHER}"
MODEL_ID="${MODEL_ID:-deepseek-v4.1-flash}"
MODEL_LABEL="${MODEL_LABEL:-DeepSeek V4.1 Flash}"
MODEL_BASE_URL="${MODEL_BASE_URL:-https://amr-link.open-design.ai/v1}"

# 精选站点：发现流第一页（默认按 updated_at 倒序）由它们组成，种类错开
RICH_IDS="${RICH_IDS:-378,359,433,270,273,259,189,235,144,305,20,166}"
RICH_LIST="'${RICH_IDS//,/',\'}'"

# 需要管理员权限：创建临时库、跨库复制、mysqldump
SUDO="sudo"
echo "[export] 源库 $SRC → 临时库 $SCRATCH"

$SUDO mysql -e "DROP DATABASE IF EXISTS \`$SCRATCH\`; CREATE DATABASE \`$SCRATCH\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;"

echo "[export] 复制表结构"
$SUDO mysqldump --no-data --skip-comments --no-tablespaces --single-transaction \
  --default-character-set=utf8mb4 "$SRC" | $SUDO mysql "$SCRATCH"

echo "[export] 复制选中的用户/站点/文件并清洗"
$SUDO mysql "$SCRATCH" <<SQL
SET NAMES utf8mb4;

-- 1) 挑站点：精选 12 个 + 100KB~1MB 最小的 12 个 + 100KB 以下的 12 个
--    用普通表而不是临时表：MySQL 不允许在同一条语句里两次打开临时表
DROP TABLE IF EXISTS pick;
CREATE TABLE pick (id BIGINT UNSIGNED PRIMARY KEY);
INSERT INTO pick VALUES $(echo "$RICH_IDS" | sed 's/,/),(/g; s/^/(/; s/$/)/');

INSERT IGNORE INTO pick
SELECT id FROM (
  SELECT s.id, s.size + COALESCE(f.kb, 0) AS bytes
    FROM $SRC.sites s
    LEFT JOIN (SELECT site_id, SUM(size) AS kb FROM $SRC.site_files GROUP BY site_id) f
           ON f.site_id = s.id
   WHERE s.status = 'active'
) t
WHERE bytes BETWEEN 102400 AND 1048576
  AND id NOT IN (SELECT id FROM pick)
ORDER BY bytes ASC
LIMIT 12;

INSERT IGNORE INTO pick
SELECT id FROM (
  SELECT s.id, s.size + COALESCE(f.kb, 0) AS bytes
    FROM $SRC.sites s
    LEFT JOIN (SELECT site_id, SUM(size) AS kb FROM $SRC.site_files GROUP BY site_id) f
           ON f.site_id = s.id
   WHERE s.status = 'active'
) t
WHERE bytes < 102400
  AND id NOT IN (SELECT id FROM pick)
ORDER BY bytes ASC
LIMIT 12;

DELETE FROM pick WHERE id NOT IN (SELECT id FROM $SRC.sites WHERE status = 'active');

-- 2) 只搬「所有者 / 站点 / 站点文件」三张表，顺序按外键依赖
INSERT INTO users
SELECT * FROM $SRC.users
 WHERE is_admin = 0
   AND id IN (SELECT owner_id FROM $SRC.sites WHERE id IN (SELECT id FROM pick));

INSERT INTO sites
SELECT * FROM $SRC.sites WHERE id IN (SELECT id FROM pick);

INSERT INTO site_files
SELECT * FROM $SRC.site_files WHERE site_id IN (SELECT id FROM pick);

-- 3) 清洗：演示用户一律登不上（随机口令哈希），邮箱换成占位地址，硬币清零
UPDATE users
   SET email         = CONCAT('demo', id, '@minepage.local'),
       password_hash = '$DEMO_LOCKED_HASH',
       coin_balance  = 0;

-- 4) 时间戳：精选站点排在最前，其余散布在一个月内（发现流按 updated_at 倒序）
UPDATE sites
   SET updated_at = DATE_FORMAT(
         DATE_SUB('2026-12-20 12:00:00', INTERVAL (FIND_IN_SET(id, $RICH_LIST) * 37) MINUTE),
         '%Y-%m-%dT%H:%i:%s.000Z')
 WHERE FIND_IN_SET(id, $RICH_LIST) > 0;

UPDATE sites
   SET updated_at = DATE_FORMAT(
         DATE_SUB('2026-11-18 12:00:00', INTERVAL (id % 2000) MINUTE),
         '%Y-%m-%dT%H:%i:%s.000Z')
 WHERE FIND_IN_SET(id, $RICH_LIST) = 0;

UPDATE sites
   SET created_at = DATE_FORMAT(
         DATE_SUB(STR_TO_DATE(LEFT(updated_at, 19), '%Y-%m-%dT%H:%i:%s'), INTERVAL 3 DAY),
         '%Y-%m-%dT%H:%i:%s.000Z');

-- 5) 留一个能登的普通账号（演示「新用户」），口令由出包时指定
SET @demo_name := IF(EXISTS(SELECT 1 FROM users WHERE username = 'demo'), 'demo-visitor', 'demo');
INSERT INTO users (email, username, password_hash, is_admin, status, bio, notify_seen_at, coin_balance, created_at)
VALUES ('demo@minepage.local', @demo_name, '$DEMO_ACCOUNT_HASH', 0, 'active', '演示账号', '', 0,
        '2026-12-18T09:00:00.000Z');
SELECT CONCAT('demo 账号用户名：', @demo_name) AS note;

-- 6) 模型配置：key 是密文，靠部署时的 MODEL_SECRET 解密
INSERT INTO agent_models
  (id, label, hint, provider, base_url, api, model, api_key,
   supports_tools, supports_vision, reasoning, context_window, max_output,
   enabled, builtin, is_default, is_compact, sort_order, created_at, updated_at)
VALUES
  ('$MODEL_ID', '$MODEL_LABEL', '快，日常改页面首选，能看图', '', '$MODEL_BASE_URL',
   'openai-completions', '$MODEL_ID', '$MODEL_KEY_CIPHER',
   1, 1, 1, 480000, 16384, 1, 1, 1, 1, 0,
   '2026-12-20T12:00:00.000Z', '2026-12-20T12:00:00.000Z');

-- 7) 汇总
SELECT
  (SELECT COUNT(*) FROM users)      AS demo_users,
  (SELECT COUNT(*) FROM sites)      AS demo_sites,
  (SELECT COUNT(*) FROM site_files) AS demo_files,
  (SELECT ROUND(SUM(size)/1048576, 1) FROM sites) AS html_mb,
  (SELECT ROUND(SUM(size)/1048576, 1) FROM site_files) AS files_mb;

-- 挑选用的工作表不能进 dump
DROP TABLE pick;
SQL

echo "[export] 导出 $OUT"
{
  echo 'SET FOREIGN_KEY_CHECKS=0;'
  $SUDO mysqldump --skip-comments --no-tablespaces --single-transaction --hex-blob \
    --default-character-set=utf8mb4 "$SCRATCH"
  echo 'SET FOREIGN_KEY_CHECKS=1;'
} | gzip -9 > "$OUT"

$SUDO mysql -e "DROP DATABASE IF EXISTS \`$SCRATCH\`;"

ls -lh "$OUT"
echo "[export] 完成：把 $OUT 下载到本机 deploy/initdb/01-demo.sql.gz（文件名决定导入顺序，必须保留编号）"
