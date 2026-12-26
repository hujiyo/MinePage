// 数据库访问层：全站 SQL 都从这里出去，换库只动这个文件。
//
// 对外三个动词 + 一个 exec：
//   get(sql, ...参数)   一行，没有就 null
//   all(sql, ...参数)   数组
//   run(sql, ...参数)   { changes, lastInsertRowid }
//   exec(sql)           单条语句
//
// 都是 async 的：MySQL 驱动天然异步，调用方一律 await。
import mysql from 'mysql2/promise';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { MYSQL_DATABASE, MYSQL_HOST, MYSQL_PASSWORD, MYSQL_PORT, MYSQL_USER } from './config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 建表语句全部幂等，每次启动跑一遍即可。
// 历史时间戳存的是 ISO 字符串，用 VARCHAR 原样存取，不折腾时区。
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    email          VARCHAR(255) NOT NULL,
    username       VARCHAR(32) NOT NULL,
    password_hash  VARCHAR(255) NOT NULL,
    is_admin       TINYINT NOT NULL DEFAULT 0,
    status         VARCHAR(20) NOT NULL DEFAULT 'active',
    bio            VARCHAR(255) NOT NULL DEFAULT '',
    notify_seen_at VARCHAR(40) NOT NULL DEFAULT '',
    coin_balance   INT NOT NULL DEFAULT 0,
    created_at     VARCHAR(40) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_users_email (email),
    UNIQUE KEY uq_users_username (username)
  ) ENGINE=InnoDB`,
  // 站名只在用户名下面唯一：两家各有一个 study 互不冲突。
  // 用户注销时站点跟着级联删除（URL 依赖 owner_id → username，无主站没法访问）。
  `CREATE TABLE IF NOT EXISTS sites (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    name        VARCHAR(32) NOT NULL,
    owner_id    BIGINT UNSIGNED NOT NULL,
    html        MEDIUMTEXT NOT NULL,
    size        BIGINT NOT NULL,
    status      VARCHAR(20) NOT NULL DEFAULT 'active',
    title       VARCHAR(120) NOT NULL DEFAULT '',
    description VARCHAR(300) NOT NULL DEFAULT '',
    tag         VARCHAR(20) NOT NULL DEFAULT '',
    views       BIGINT NOT NULL DEFAULT 0,
    created_at  VARCHAR(40) NOT NULL,
    updated_at  VARCHAR(40) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_sites_owner_name (owner_id, name),
    KEY idx_sites_owner (owner_id),
    CONSTRAINT fk_sites_owner FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token      VARCHAR(128) NOT NULL,
    user_id    BIGINT UNSIGNED NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    expires_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (token),
    KEY idx_sessions_user (user_id),
    KEY idx_sessions_expiry (expires_at),
    CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  `CREATE TABLE IF NOT EXISTS email_codes (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    email       VARCHAR(255) NOT NULL,
    purpose     VARCHAR(20) NOT NULL,
    code_hash   VARCHAR(64) NOT NULL,
    attempts    INT NOT NULL DEFAULT 0,
    created_at  VARCHAR(40) NOT NULL,
    expires_at  VARCHAR(40) NOT NULL,
    consumed_at VARCHAR(40) NULL,
    PRIMARY KEY (id),
    KEY idx_codes_email (email, purpose)
  ) ENGINE=InnoDB`,
  // 多文件站点：一个站点下的所有文件（子页面、样式、脚本、图片…）。
  // 入口页约定为 index.html；老的单文件站点仍然走 sites.html，两套并存。
  `CREATE TABLE IF NOT EXISTS site_files (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    site_id    BIGINT UNSIGNED NOT NULL,
    path       VARCHAR(200) NOT NULL,
    content    MEDIUMBLOB NOT NULL,
    size       BIGINT NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_site_files (site_id, path),
    KEY idx_site_files_site (site_id),
    CONSTRAINT fk_site_files FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  // 卡片自定义封面：一站一张，原图字节直接入库（≤2MB）。
  // 单独建表而不是给 sites 加列：加表对生产存量数据更安全，也避免 SELECT * 时把图片拖出来。
  `CREATE TABLE IF NOT EXISTS site_covers (
    site_id    BIGINT UNSIGNED NOT NULL,
    mime       VARCHAR(20) NOT NULL,
    size       BIGINT NOT NULL,
    bytes      MEDIUMBLOB NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (site_id),
    CONSTRAINT fk_site_covers_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  // 社区互动：点赞（一人一站最多一条）
  `CREATE TABLE IF NOT EXISTS likes (
    site_id    BIGINT UNSIGNED NOT NULL,
    user_id    BIGINT UNSIGNED NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (site_id, user_id),
    CONSTRAINT fk_likes_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE,
    CONSTRAINT fk_likes_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  // 评论：reply_to 指向同站内另一条评论（只做一级回复）。
  `CREATE TABLE IF NOT EXISTS comments (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    site_id    BIGINT UNSIGNED NOT NULL,
    user_id    BIGINT UNSIGNED NOT NULL,
    reply_to   BIGINT UNSIGNED NULL,
    content    TEXT NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (id),
    KEY idx_comments_site (site_id),
    CONSTRAINT fk_comments_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE,
    CONSTRAINT fk_comments_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_comments_reply FOREIGN KEY (reply_to) REFERENCES comments (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  // 收藏：一人一站最多一条；folder 只存收藏夹名字（简单版不建独立收藏夹表）。
  `CREATE TABLE IF NOT EXISTS favorites (
    site_id    BIGINT UNSIGNED NOT NULL,
    user_id    BIGINT UNSIGNED NOT NULL,
    folder     VARCHAR(60) NOT NULL DEFAULT '默认收藏夹',
    created_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (site_id, user_id),
    KEY idx_favorites_user (user_id),
    CONSTRAINT fk_favorites_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE,
    CONSTRAINT fk_favorites_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  // 收藏夹：用户自建的收藏夹名（空夹子也要能存在、能改名）。
  // favorites.folder 只存名字，这里管「夹子本身」；两边靠名字对齐，改名时一起改。
  `CREATE TABLE IF NOT EXISTS favorite_folders (
    user_id    BIGINT UNSIGNED NOT NULL,
    name       VARCHAR(60) NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (user_id, name),
    CONSTRAINT fk_fav_folders_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  // 硬币流水：余额（users.coin_balance）是缓存，这张表才是事实，出问题可从这里重算。
  // UNIQUE(user_id, reason, ref) 同时承担幂等：签到用 ref='YYYY-MM-DD'，同一天重复插入直接被挡。
  `CREATE TABLE IF NOT EXISTS coin_ledger (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id    BIGINT UNSIGNED NOT NULL,
    delta      INT NOT NULL,
    reason     VARCHAR(20) NOT NULL,
    ref        VARCHAR(64) NOT NULL,
    site_id    BIGINT UNSIGNED NULL,
    from_user_id BIGINT UNSIGNED NULL,
    created_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_coin_ledger_once (user_id, reason, ref),
    KEY idx_coin_ledger_user (user_id, id),
    KEY idx_coin_ledger_site (site_id),
    CONSTRAINT fk_coin_ledger_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_coin_ledger_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE SET NULL
  ) ENGINE=InnoDB`,
  // 投给某个站点的硬币：一人一站一条，count ≤ MAX_COINS_PER_SITE。
  // 只增不改、没有删除路径——页面「收到多少枚」是永久记录，作者花掉自己的币不会让它变小。
  `CREATE TABLE IF NOT EXISTS coin_charges (
    site_id    BIGINT UNSIGNED NOT NULL,
    user_id    BIGINT UNSIGNED NOT NULL,
    count      TINYINT UNSIGNED NOT NULL DEFAULT 0,
    updated_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (site_id, user_id),
    KEY idx_coin_charges_site (site_id),
    CONSTRAINT fk_coin_charges_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE,
    CONSTRAINT fk_coin_charges_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  // 关注：follower 关注 followee。
  `CREATE TABLE IF NOT EXISTS follows (
    follower_id BIGINT UNSIGNED NOT NULL,
    followee_id BIGINT UNSIGNED NOT NULL,
    created_at  VARCHAR(40) NOT NULL,
    PRIMARY KEY (follower_id, followee_id),
    KEY idx_follows_target (followee_id),
    CONSTRAINT fk_follows_follower FOREIGN KEY (follower_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_follows_followee FOREIGN KEY (followee_id) REFERENCES users (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  // 浏览历史：一人一站一条，重复浏览只刷新时间（简单版，不做时长/次数）。
  `CREATE TABLE IF NOT EXISTS view_history (
    user_id   BIGINT UNSIGNED NOT NULL,
    site_id   BIGINT UNSIGNED NOT NULL,
    viewed_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (user_id, site_id),
    KEY idx_history_time (user_id, viewed_at),
    CONSTRAINT fk_history_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_history_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  // 私信：按发送时间排，read_at 为空表示收件人还没看。
  `CREATE TABLE IF NOT EXISTS messages (
    id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    sender_id   BIGINT UNSIGNED NOT NULL,
    receiver_id BIGINT UNSIGNED NOT NULL,
    content     TEXT NOT NULL,
    created_at  VARCHAR(40) NOT NULL,
    read_at     VARCHAR(40) NULL,
    PRIMARY KEY (id),
    KEY idx_messages_receiver (receiver_id, read_at),
    KEY idx_messages_sender (sender_id),
    CONSTRAINT fk_messages_sender FOREIGN KEY (sender_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_messages_receiver FOREIGN KEY (receiver_id) REFERENCES users (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  // MCP 密钥：只存 sha256，明文不落库；吊销 = 删行。
  `CREATE TABLE IF NOT EXISTS mcp_tokens (
    id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id      BIGINT UNSIGNED NOT NULL,
    label        VARCHAR(60) NOT NULL,
    token_hash   VARCHAR(64) NOT NULL,
    created_at   VARCHAR(40) NOT NULL,
    last_used_at VARCHAR(40) NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_mcp_tokens_hash (token_hash),
    KEY idx_mcp_tokens_user (user_id),
    CONSTRAINT fk_mcp_tokens_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  // 工作区会话：一个站点（草稿）下可以有多个对话线程。
  // 老库补 thread_id 列由 migrate() 负责（见下面 ensureColumn），这里只建新表。
  `CREATE TABLE IF NOT EXISTS agent_threads (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    site_id    BIGINT UNSIGNED NOT NULL,
    title      VARCHAR(120) NOT NULL DEFAULT '',
    model      VARCHAR(40) NOT NULL DEFAULT '',
    mode       VARCHAR(12) NOT NULL DEFAULT 'code',
    -- 压缩摘要：很长的会话把旧消息压成结构化摘要，只留最近的原文。
    -- summary_upto 是水位线（压到哪条消息 id），保证增量幂等。
    summary      MEDIUMTEXT NULL,
    summary_upto BIGINT UNSIGNED NOT NULL DEFAULT 0,
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (id),
    KEY idx_agent_threads_site (site_id, updated_at),
    CONSTRAINT fk_agent_threads_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  // 工作区对话记录：一条消息属于某个会话。
  // thread_id 可空只为兼容老数据，migrate() 会给它回填一个「默认会话」。
  `CREATE TABLE IF NOT EXISTS site_messages (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    site_id    BIGINT UNSIGNED NOT NULL,
    thread_id  BIGINT UNSIGNED NULL,
    role       VARCHAR(12) NOT NULL,
    content    TEXT NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (id),
    KEY idx_site_messages_site (site_id, id),
    KEY idx_site_messages_thread (thread_id, id),
    CONSTRAINT fk_site_messages_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE,
    CONSTRAINT fk_site_messages_thread FOREIGN KEY (thread_id) REFERENCES agent_threads (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  // 版本快照：每次改动存一个「状态点」。
  //
  // 语义（2026-11 改）：这里存的是**改完之后**的完整状态点，不再是「改动前的旧内容」。
  //   - kind='full'  本轮存了整站所有文件的完整内容（基准点）
  //   - kind='delta' 只存和上一版相比变化的文件 + 删除列表
  // 为什么这么做：用户要「点历史里的第 N 版，右侧预览就显示第 N 版」。
  // 旧设计存的是「改动前」的东西，天然回答不了「第 N 版长什么样」。
  //
  // seq 是站内永久递增的编号（1、2、3…），删了旧的也不重排，
  // 这样「上次说的 #7」永远指同一个版本。
  // parent_seq 指向这条快照是从哪一版接着改的，回滚后继续改会分出支线（列表里不区分）。
  `CREATE TABLE IF NOT EXISTS site_snapshots (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    site_id    BIGINT UNSIGNED NOT NULL,
    thread_id  BIGINT UNSIGNED NULL,
    seq        INT NOT NULL DEFAULT 0,
    parent_seq INT NOT NULL DEFAULT 0,
    kind       VARCHAR(10) NOT NULL DEFAULT 'delta',
    label      VARCHAR(200) NOT NULL DEFAULT '',
    files      MEDIUMBLOB NOT NULL,
    size       BIGINT NOT NULL DEFAULT 0,
    created_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uniq_site_snapshots_seq (site_id, seq),
    KEY idx_site_snapshots_site (site_id, seq),
    CONSTRAINT fk_site_snapshots_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  // 站点当前状态指针：当前文件内容对应哪个版本号。
  // 单独一张表而不是塞进 sites：只有改过文件的站才有记录，472 个已发布站不用占位；
  // 而且这是「状态」不是「站点属性」，更新频率高，混在主表里会把主表写热。
  `CREATE TABLE IF NOT EXISTS site_current (
    site_id     BIGINT UNSIGNED NOT NULL,
    seq         INT NOT NULL DEFAULT 0,
    dirty       TINYINT NOT NULL DEFAULT 0,
    updated_at  VARCHAR(40) NOT NULL,
    PRIMARY KEY (site_id),
    CONSTRAINT fk_site_current_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  // 模型配置表的元信息：单行（id=1）。目前只存「种子灌过没有」。
  //
  // 为什么需要这张表：判断「要不要灌种子」不能只看 agent_models 是否为空 ——
  // 管理员故意删光模型后重启，空表会被当成「新库」再灌一遍，删除被撤销。
  `CREATE TABLE IF NOT EXISTS agent_models_meta (
    id         TINYINT NOT NULL,
    seeded     TINYINT NOT NULL DEFAULT 0,
    updated_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (id)
  ) ENGINE=InnoDB`,
  // 会话里的图片附件：用户上传或粘贴到对话栏的图。
  //
  // 单独建表而不是塞进 site_messages：一条消息可能带多张图，
  // 而图片是二进制（几 MB），混在消息表里会让「翻聊天记录」这个高频查询变慢。
  // 消息上只存 id 列表（site_messages.attach_ids），用的时候再按 id 捞。
  `CREATE TABLE IF NOT EXISTS agent_attachments (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    site_id    BIGINT UNSIGNED NOT NULL,
    thread_id  BIGINT UNSIGNED NULL,
    user_id    BIGINT UNSIGNED NOT NULL,
    mime       VARCHAR(40) NOT NULL,
    size       BIGINT NOT NULL,
    sha256     CHAR(64) NOT NULL DEFAULT '',
    bytes      MEDIUMBLOB NOT NULL,
    created_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (id),
    KEY idx_agent_attachments_thread (thread_id, id),
    KEY idx_agent_attachments_sha (site_id, sha256),
    KEY idx_agent_attachments_user (user_id, created_at),
    CONSTRAINT fk_agent_attachments_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,
  // agent 任务：一轮对话是一个任务。HTTP 立刻返回 taskId，前端轮询进度。
  //
  // 为什么不把任务塞进 site_messages：消息是「说了什么」，任务是「干到哪一步了」，
  // 生命周期完全不同——消息要永久保留，任务跑完 24 小时就可以清掉。
  // 而且状态会被高频更新（每执行一个工具一次），混在消息表里会把表写热。
  // agent 任务表。**一行任务 = 一条完整的对话回合**：
  //   user_text  → 用户说了什么
  //   result     → agent 最后回了什么
  //   events     → 中间过程（思考 / 工具 / 耗时）
  //
  // 为什么要自带 user_text / attach_ids（2026-11 加）：
  //   以前「气泡」从 LangGraph 检查点读、「执行过程面板」从这张表读，两套数据
  //   没有任何 ID 关联，只能靠**回复正文内容**去猜哪个任务配哪个气泡。
  //   一旦内容对不上（最典型：用户点了停止，result 是「好的，停在这儿了…」
  //   这种补出来的收尾文案，而检查点里只有模型真说过的半句话），
  //   面板就挂不上去、刷新后凭空消失。
  //   现在把用户输入也存进来，一个任务行就能独立画出「用户气泡 + 过程面板 +
  //   回复气泡」这一整组 UI，**不再需要任何跨表配对**。
  `CREATE TABLE IF NOT EXISTS agent_tasks (
    id         VARCHAR(32) NOT NULL,
    site_id    BIGINT UNSIGNED NOT NULL,
    thread_id  BIGINT UNSIGNED NOT NULL,
    user_id    BIGINT UNSIGNED NOT NULL,
    model      VARCHAR(40) NOT NULL DEFAULT '',
    -- 用户这一轮说的话。空串表示「只发了图没打字」。
    user_text  MEDIUMTEXT NULL,
    -- 这一轮带的图片 id，逗号拼接（沿用 site_messages.attach_ids 的老约定）。
    -- 空串 = 没图片，是合法状态，不需要迁移。
    attach_ids VARCHAR(200) NOT NULL DEFAULT '',
    status     VARCHAR(20) NOT NULL,
    step       INT NOT NULL DEFAULT 0,
    steps      MEDIUMTEXT NULL,
    -- 细粒度事件流：text / reasoning / llm_start / tool_end / retry / step_end。
    -- 和 steps 分开存：steps 是老的扁平摘要（版本标签里的「改了 N 处」用它），
    -- events 是给「执行过程」面板用的（带耗时、思考内容、重试记录）。
    events     MEDIUMTEXT NULL,
    result     MEDIUMTEXT NULL,
    error      TEXT NULL,
    -- 注意别叫 usage：USAGE 是 MySQL 8 的保留字（权限名），建表会直接语法错误
    token_usage VARCHAR(200) NOT NULL DEFAULT '',
    created_at VARCHAR(40) NOT NULL,
    updated_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (id),
    KEY idx_agent_tasks_thread (thread_id, status),
    KEY idx_agent_tasks_user (user_id, created_at),
    CONSTRAINT fk_agent_tasks_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE,
    CONSTRAINT fk_agent_tasks_thread FOREIGN KEY (thread_id) REFERENCES agent_threads (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,

  // 执行过程事件流（v2）：append-only，一行一个事件。
  //
  // 为什么不再塞在 agent_tasks.events 里：
  //   以前那个 MEDIUMTEXT 列每次进度更新都要**整包重写**，而且写之前要
  //   `JSON.stringify(...).slice(0, 400_000)` —— 对 JSON 字符串做截断会把结构切坏，
  //   前端 JSON.parse 失败后整个「执行过程」面板凭空消失（且数据已经烂在库里）。
  //
  //   改成独立表之后：只 INSERT 从不 UPDATE，没有截断，天然有序，
  //   还能按 seq > ? 增量拉取（为将来 SSE 铺路）。
  //
  // 老的 agent_tasks.events 列**保留不删**：历史任务还要靠它渲染（v1 回退路径）。
  `CREATE TABLE IF NOT EXISTS agent_task_events (
    task_id VARCHAR(32) NOT NULL,
    seq     INT NOT NULL,
    type    VARCHAR(32) NOT NULL,
    t       BIGINT NOT NULL DEFAULT 0,
    data    MEDIUMTEXT NOT NULL,
    PRIMARY KEY (task_id, seq),
    CONSTRAINT fk_task_events FOREIGN KEY (task_id)
      REFERENCES agent_tasks (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,

  // LangGraph 的检查点存储。agent 每走完一个 superstep 就存一份完整状态，
  // 崩溃后能从最后一个检查点接着跑（这就是 checkpoint 的核心价值）。
  //
  // 为什么不用外键约束：LangGraph 的 saver 是按 thread_id 字符串读写的，
  // 而 agent_threads.id 是自增整数。这里 thread_id 存的是字符串化的会话 id，
  // 不加外键是为了让 saver 能被独立测试（不依赖 agent_threads 有对应行）。
  // 会话删除时由 deleteThread() 显式清理，server 侧负责调用。
  //
  // checkpoint / metadata / value 三个列存的是 `<type>\n<base64>`：
  // 前面是 serde 类型名（json），后面是序列化后的字节。
  // 用 LONGTEXT 而不是 BLOB，方便直接 mysql 命令行里看内容。
  `CREATE TABLE IF NOT EXISTS agent_checkpoints (
    thread_id     VARCHAR(64) NOT NULL,
    checkpoint_ns VARCHAR(128) NOT NULL DEFAULT '',
    checkpoint_id VARCHAR(64) NOT NULL,
    parent_id     VARCHAR(64) NULL,
    type          VARCHAR(32) NOT NULL DEFAULT 'json',
    checkpoint    LONGTEXT NOT NULL,
    metadata      LONGTEXT NOT NULL,
    created_at    VARCHAR(40) NOT NULL,
    PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id),
    KEY idx_agent_ckpt_thread (thread_id, checkpoint_ns, checkpoint_id)
  ) ENGINE=InnoDB`,

  // 每个 superstep 里各个任务产生的中间写入（pending writes）。
  // 主键的 idx 段既放「普通 channel 的数组下标」，也放 WRITES_IDX_MAP 里
  // 特殊 channel 的固定下标（RESUME / ERROR 等）。
  `CREATE TABLE IF NOT EXISTS agent_checkpoint_writes (
    thread_id     VARCHAR(64) NOT NULL,
    checkpoint_ns VARCHAR(128) NOT NULL DEFAULT '',
    checkpoint_id VARCHAR(64) NOT NULL,
    task_id       VARCHAR(64) NOT NULL,
    task_path     VARCHAR(256) NOT NULL DEFAULT '',
    idx           INT NOT NULL,
    channel       VARCHAR(128) NOT NULL,
    type          VARCHAR(32) NOT NULL DEFAULT 'json',
    value         LONGTEXT NULL,
    created_at    VARCHAR(40) NOT NULL,
    PRIMARY KEY (thread_id, checkpoint_ns, checkpoint_id, task_id, idx),
    KEY idx_agent_ckpt_writes_thread (thread_id, checkpoint_ns, checkpoint_id)
  ) ENGINE=InnoDB`,
  // 首页轮播位：管理员指定「第几个位置放哪个站」，title/subtitle 空串表示跟随站点自身。
  // 站点被删时轮播位跟着级联删除，不会留下指向不存在页面的卡片。

  `CREATE TABLE IF NOT EXISTS banners (
    id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    site_id    BIGINT UNSIGNED NOT NULL,
    title      VARCHAR(120) NOT NULL DEFAULT '',
    subtitle   VARCHAR(200) NOT NULL DEFAULT '',
    sort_order INT NOT NULL DEFAULT 0,
    enabled    TINYINT NOT NULL DEFAULT 1,
    created_at VARCHAR(40) NOT NULL,
    PRIMARY KEY (id),
    KEY idx_banners_order (sort_order, id),
    CONSTRAINT fk_banners_site FOREIGN KEY (site_id) REFERENCES sites (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`,

  // agent 可用模型：以前写死在 lib/agent/models.js，现在改成后台可配。
  //
  // 几个刻意的设计：
  //   - id 就是 models.js 里原来的 key（claude-haiku-5.5 等），会话表的
  //     agent_threads.model 存的是这个字符串，所以迁过来不用改历史数据
  //   - label / hint 是给人看的，provider / model 是给接口用的
  //   - api_key 存密文（见 lib/agent/crypto.js），明文永不入库
  //   - builtin=1 表示「从代码里种进来的」，界面上标一下来源，其余行为完全一样
  //   - enabled=0 的模型不出现在用户的模型选择器里，但后台还能看到、能重新启用
  `CREATE TABLE IF NOT EXISTS agent_models (
    id             VARCHAR(64) NOT NULL,
    label          VARCHAR(80) NOT NULL DEFAULT '',
    hint           VARCHAR(200) NOT NULL DEFAULT '',
    provider       VARCHAR(60) NOT NULL DEFAULT '',
    base_url       VARCHAR(500) NOT NULL DEFAULT '',
    api            VARCHAR(40) NOT NULL DEFAULT 'openai-completions',
    model          VARCHAR(120) NOT NULL DEFAULT '',
    api_key        VARCHAR(500) NOT NULL DEFAULT '',
    supports_tools TINYINT NOT NULL DEFAULT 1,
    supports_vision TINYINT NOT NULL DEFAULT 1,
    reasoning      TINYINT NOT NULL DEFAULT 0,
    context_window BIGINT NOT NULL DEFAULT 128000,
    max_output     BIGINT NOT NULL DEFAULT 8192,
    enabled        TINYINT NOT NULL DEFAULT 1,
    builtin        TINYINT NOT NULL DEFAULT 0,
    is_default     TINYINT NOT NULL DEFAULT 0,
    is_compact     TINYINT NOT NULL DEFAULT 0,
    sort_order     INT NOT NULL DEFAULT 0,
    created_at     VARCHAR(40) NOT NULL,
    updated_at     VARCHAR(40) NOT NULL,
    PRIMARY KEY (id)
  ) ENGINE=InnoDB`,
];

export class Database {
  constructor() {
    this.pool = null;
    this.ready = null;
  }

  async #connect() {
    if (this.pool) return this.pool;

    this.pool = mysql.createPool({
      charset: 'utf8mb4',
      connectionLimit: 10,
      database: MYSQL_DATABASE,
      decimalNumbers: true,
      host: MYSQL_HOST,
      namedPlaceholders: false,
      password: MYSQL_PASSWORD,
      port: MYSQL_PORT,
      user: MYSQL_USER,
    });

    // 顺手验一下连接与库的存在，错就第一时间炸清楚
    await this.pool.query('SELECT 1');
    for (const ddl of SCHEMA) await this.pool.query(ddl);
    await this.#migrate(this.pool);

    return this.pool;
  }

  #handle() {
    if (!this.ready) this.ready = this.#connect();
    return this.ready;
  }

  // 老库升级：给已有表补新列（新库建表时已带上，这里幂等兜底）。
  // 索引 / 外键 / NOT NULL 这类结构变更做不到幂等，统一交给 scripts/migrate-user-space.mjs。
  async #migrate(target) {
    const ensureColumn = async (table, name, ddl) => {
      const [cols] = await target.query(
        `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
        [MYSQL_DATABASE, table, name],
      );
      if (cols.length === 0) {
        await target.query(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
      }
    };

    const ensureIndex = async (table, name, ddl) => {
      const [rows] = await target.query(
        `SELECT INDEX_NAME AS name FROM information_schema.STATISTICS
          WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
        [MYSQL_DATABASE, table, name],
      );
      if (rows.length === 0) {
        await target.query(`ALTER TABLE ${table} ADD ${ddl}`);
      }
    };

    await ensureColumn('users', 'bio', "bio VARCHAR(255) NOT NULL DEFAULT ''");
    await ensureColumn('users', 'notify_seen_at', "notify_seen_at VARCHAR(40) NOT NULL DEFAULT ''");
    await ensureColumn('sites', 'title', "title VARCHAR(120) NOT NULL DEFAULT ''");
    await ensureColumn('sites', 'description', "description VARCHAR(300) NOT NULL DEFAULT ''");
    await ensureColumn('sites', 'tag', "tag VARCHAR(20) NOT NULL DEFAULT ''");
    await ensureColumn('sites', 'views', 'views BIGINT NOT NULL DEFAULT 0');
    await ensureColumn('users', 'coin_balance', 'coin_balance INT NOT NULL DEFAULT 0');

    // 会话加「模式」：chat（只聊不改） / code（能读写文件）。
    // 老库默认给 code，因为在此之前所有会话都是能干活的。
    await ensureColumn(
      'agent_threads',
      'mode',
      "mode VARCHAR(12) NOT NULL DEFAULT 'code' AFTER model",
    );

    // 消息挂附件的 id 列表（逗号分隔）。图片本体在 agent_attachments。
    await ensureColumn(
      'site_messages',
      'attach_ids',
      "attach_ids VARCHAR(255) NOT NULL DEFAULT ''",
    );

    // 会话压缩摘要 + 水位线（老库补列）
    await ensureColumn('agent_threads', 'summary', 'summary MEDIUMTEXT NULL');
    await ensureColumn(
      'agent_threads',
      'summary_upto',
      'summary_upto BIGINT UNSIGNED NOT NULL DEFAULT 0',
    );

    // 快照表从「改动前」改成「状态点」：老的三个列补上。
    await ensureColumn('site_snapshots', 'seq', 'seq INT NOT NULL DEFAULT 0');
    await ensureColumn('site_snapshots', 'parent_seq', 'parent_seq INT NOT NULL DEFAULT 0');
    await ensureColumn('site_snapshots', 'kind', "kind VARCHAR(10) NOT NULL DEFAULT 'delta'");

    // 老格式（seq=0）的快照存的是「改动前的旧内容」，新模型表达不了它们，
    // 界面上也无法渲染 —— 与其留着半吊子数据，不如清掉。
    // 只在迁移时发生一次；新库里这个语句删 0 行。
    await target.query('DELETE FROM site_snapshots WHERE seq = 0');

    await ensureIndex(
      'site_snapshots',
      'uniq_site_snapshots_seq',
      'UNIQUE INDEX uniq_site_snapshots_seq (site_id, seq)',
    );

    // 当前指针表：给「改过文件」的站补一条，指向它最后一版快照。
    await target.query(
      `INSERT IGNORE INTO site_current (site_id, seq, dirty, updated_at)
       SELECT site_id, MAX(seq), 0, ?
         FROM site_snapshots GROUP BY site_id`,
      [new Date().toISOString()],
    );

    // 附件去重：同一张图重复粘贴只存一份。
    await ensureColumn('agent_attachments', 'sha256', "sha256 CHAR(64) NOT NULL DEFAULT ''");
    await ensureIndex(
      'agent_attachments',
      'idx_agent_attachments_sha',
      'INDEX idx_agent_attachments_sha (site_id, sha256)',
    );
    await ensureIndex(
      'agent_attachments',
      'idx_agent_attachments_user',
      'INDEX idx_agent_attachments_user (user_id, created_at)',
    );

    // 任务事件流（给「执行过程」面板用）。老库补列。
    await ensureColumn('agent_tasks', 'events', 'events MEDIUMTEXT NULL');

    // 任务自带「用户输入 + 附件 id」：让一个任务行能独立画出整组 UI
    // （用户气泡 + 过程面板 + 回复气泡），不再依赖检查点做跨表配对。
    //
    // 老库里这两列是 NULL / 空串：
    //   - attach_ids = '' 是**合法状态**（等于「这轮没发图」），代码天然处理
    //   - user_text   = NULL 表示老任务没有记录用户输入，渲染时会回退到
    //     「只画过程面板 + 回复气泡」，不会画出一个空的用户气泡
    await ensureColumn('agent_tasks', 'user_text', 'user_text MEDIUMTEXT NULL AFTER model');
    await ensureColumn(
      'agent_tasks',
      'attach_ids',
      "attach_ids VARCHAR(200) NOT NULL DEFAULT '' AFTER user_text",
    );

    // 工作区改成「一个草稿可以有多条会话」：老库的 site_messages 没有 thread_id，
    // 补列 + 补索引，然后给每个有消息的站点回填一个「默认会话」。
    await ensureColumn('site_messages', 'thread_id', 'thread_id BIGINT UNSIGNED NULL AFTER site_id');
    await ensureIndex('site_messages', 'idx_site_messages_thread', 'INDEX idx_site_messages_thread (thread_id, id)');
    await this.#backfillThreads(target);
  }

  /**
   * 给「有消息但没有会话」的站点补一个默认会话，并把它的消息挂上去。
   * 幂等：已经回填过的站点不会再动；新库没有任何消息，这一步什么都不做。
   */
  async #backfillThreads(target) {
    const [orphans] = await target.query(
      `SELECT DISTINCT site_id FROM site_messages WHERE thread_id IS NULL`,
    );
    if (orphans.length === 0) return;

    const now = new Date().toISOString();
    for (const { site_id: siteId } of orphans) {
      const [existing] = await target.query(
        "SELECT id FROM agent_threads WHERE site_id = ? ORDER BY id LIMIT 1",
        [siteId],
      );
      let threadId = existing[0]?.id;
      if (!threadId) {
        const [created] = await target.query(
          `INSERT INTO agent_threads (site_id, title, model, created_at, updated_at)
           VALUES (?, '默认会话', '', ?, ?)`,
          [siteId, now, now],
        );
        threadId = created.insertId;
      }
      await target.query(
        'UPDATE site_messages SET thread_id = ? WHERE site_id = ? AND thread_id IS NULL',
        [threadId, siteId],
      );
    }
    console.log(`回填了 ${orphans.length} 个站点的默认会话`);
  }

  /** 一行，没有就 null。 */
  async get(sql, ...params) {
    const [rows] = await (await this.#handle()).query(sql, params);
    return rows[0] ?? null;
  }

  /** 多行。 */
  async all(sql, ...params) {
    const [rows] = await (await this.#handle()).query(sql, params);
    return rows;
  }

  /** 写入，返回 { changes, lastInsertRowid }。 */
  async run(sql, ...params) {
    const [result] = await (await this.#handle()).query(sql, params);
    return { changes: result.affectedRows ?? 0, lastInsertRowid: result.insertId ?? 0 };
  }

  /** 单条语句。 */
  async exec(sql) {
    await (await this.#handle()).query(sql);
  }

  /** 同一连接上的事务；回调失败时回滚站点及其文件的全部改动。 */
  async withTransaction(callback) {
    const connection = await (await this.#handle()).getConnection();
    const query = async (sql, params) => (await connection.query(sql, params))[0];
    const tx = {
      get: async (sql, ...params) => (await query(sql, params))[0] ?? null,
      all: async (sql, ...params) => query(sql, params),
      run: async (sql, ...params) => {
        const result = await query(sql, params);
        return { changes: result.affectedRows ?? 0, lastInsertRowid: result.insertId ?? 0 };
      },
    };
    try {
      await connection.beginTransaction();
      const result = await callback(tx);
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  /**
   * 是不是唯一键冲突。
   * 判断方式属于驱动细节（SQLite 看错误文本，MySQL 看 ER_DUP_ENTRY），
   * 所以放在这一层，业务代码不要去认错误字符串。
   */
  isDuplicateError(err) {
    return err?.code === 'ER_DUP_ENTRY';
  }

  async closeDb() {
    if (this.pool) {
      const p = this.pool;
      this.pool = null;
      this.ready = null;
      await p.end();
    }
  }
}

export const db = new Database();
