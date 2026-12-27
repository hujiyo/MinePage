# 一键部署（Docker Compose）

这个目录里的东西只做一件事：**在别人的机器上用一条命令把 MinePage 跑起来**，
不用装 Node、不用装 MySQL、不用改代码。

- 应用和数据库都跑在容器里，数据存在 Docker 命名卷 `minepage_db-data` 里
- 首次启动会自动建表，并导入一份演示数据（预置用户 + 站点）
- 智能体的模型配置和 API Key 已经放进演示数据（key 是密文），起来就能聊

---

## 1. 跑起来

### Windows

1. 装 [Docker Desktop](https://www.docker.com/products/docker-desktop/)（勾选 WSL2 后端），
   装完启动它，**等托盘图标变绿**。
2. 双击 `deploy\一键启动.cmd`。
3. 等 1–3 分钟，脚本会打印网址和管理员口令。

> 路径别放在中文很深的目录里（例如桌面上带 emoji 的文件夹），
> Docker Desktop 的文件共享偶尔会抽风，放在 `D:\minepage` 这种短路径最稳。

### Linux / macOS

```bash
./deploy/deploy.sh
```

脚本会依次：生成 `.env`（随机数据库口令、管理员口令）→ 构建/载入镜像 →
`docker compose up -d` → 轮询 `/healthz` 直到真的能访问 → 打印网址和账号。

### 手动（出问题时排查用）

```bash
cp deploy/env.example .env
# 把 .env 里四个 CHANGE_ME 换成随机串（deploy 脚本会自动做）
docker compose up -d --build
docker compose logs -f app      # 看启动日志
```

**基础要求**：Docker Desktop / Docker Engine 24+，compose v2（`docker compose`），
磁盘 8 GB 空余，内存建议 ≥ 4 GB（数据库容器占 300–500 MB）。

---

## 2. 首次启动会发生什么

| 顺序 | 动作 |
|---|---|
| 1 | MySQL 容器初始化数据目录（第一次约 20–40 秒） |
| 2 | 数据卷为空 → 执行 `deploy/initdb/*.sql.gz`：建全部表 + 写入演示数据 |
| 3 | 应用容器等数据库就绪（最多 120 秒），然后启动 `node server.js` |
| 4 | 应用启动时补跑幂等迁移、灌模型配置种子、在「库里没有管理员」时创建管理员 |
| 5 | 健康检查通过，脚本打印地址 |

演示数据里有什么：

- **29 个预置用户 / 36 个站点**（站点带完整 HTML 和多文件资源，首页卡片能直接预览）
- **一条模型配置**，API Key 以密文形式存在 `agent_models` 表里
- 登录会话、聊天记录、思维链、附件、点赞评论、收藏历史**全部为空**——
  就是「平台上已经有别人的内容，但你自己是个新用户」的初始状态

想改演示数据：替换 `deploy/initdb/01-demo.sql.gz` 后删卷重来
（`docker compose down -v && ./deploy/deploy.sh`）。文件名决定导入顺序，编号必须保留。

---

## 3. 账号

| 账号 | 口令 | 用途 |
|---|---|---|
| `admin` | 见 `.env` 的 `ADMIN_PASSWORD`（脚本会打印） | 管理后台 `/admin` |
| `demo` | `demo1234` | 普通用户，用来看「新用户」视角 |

管理员只在数据库里没有管理员时创建一次。改过密码后重启不会被覆盖。

想再建一个新用户：不配 SMTP 时注册验证码打印在 `docker compose logs app` 里：

```bash
docker compose logs app | grep -A3 验证码
```

---

## 4. 智能体（agent）是怎么「自包含」的

- **运行时依赖**：`@langchain/*`、mysql2、nodemailer 全在镜像里，不再需要 `npm install`
- **配置**：8 个内置模型的种子在启动时写入数据库，默认模型已设好
- **Key**：加密后存在数据库 `agent_models.api_key`（`v1:iv:tag:cipher`），
  解密密钥是 `.env` 里的 `MODEL_SECRET`。两样必须配对：
  **换了 `MODEL_SECRET`，库里已有的 key 就解不开**，界面会显示「没有配置 API Key」
- **网络**：模型走 `LLM_BASE_URL` 指向的网关（默认 `https://amr-link.open-design.ai/v1`），
  容器需要能出网访问它
- **断网/没 key 时**：agent 会返回明确的「没有配置 API Key」提示，
  上传、浏览、社区、后台全部照常可用

想换 key：登录 `/admin` → 模型配置 → 填新的 API Key 保存（会用 `MODEL_SECRET` 重新加密）。

---

## 5. 常用命令

```bash
docker compose ps                 # 看状态
docker compose logs -f app        # 应用日志（验证码也在这里）
docker compose logs -f db         # 数据库日志
docker compose down               # 停止（数据保留）
docker compose down -v            # 停止并清空数据（慎用）

./deploy/deploy.sh down           # 同 down
./deploy/deploy.sh reset          # 同 down -v
./deploy/deploy.sh logs           # 同 logs -f app
```

备份 / 恢复：

```bash
./deploy/backup.sh                       # 生成 backup-YYYYmmdd-HHMMSS.sql.gz
./deploy/restore.sh backup-xxx.sql.gz    # 覆盖恢复
```

Windows 上没有 bash，用同一条命令原理即可：

```powershell
docker compose exec -T db mysqldump -uroot -p<ROOT_PWM> --single-transaction minepage > backup.sql
```

---

## 6. 做成离线安装包（发给同学/老师）

在有网、有 Docker 的机器上：

```bash
docker compose build
docker save minepage:0.1.0 mysql:8.4 | gzip > minepage-image.tar.gz

# 生成 dist/minepage-0.1.0/ 整个文件夹（源码 + 脚本 + 演示数据 + 已填好的 .env）
# 上面那个 minepage-image.tar.gz 放在仓库根或 deploy/ 下，会被自动带进去
node deploy/tools/make-bundle.mjs
```

生成出来的目录结构：

```
minepage/
├─ minepage-image.tar.gz     # 两个镜像
├─ docker-compose.yml
├─ Dockerfile                # 保留，万一要重建
├─ deploy/                   # 脚本 + initdb/01-demo.sql.gz
├─ lib/ public/ server.js package.json package-lock.json
├─ docs/DEPLOY.md
├─ README.md                 # 包的入口：快速开始、账号、常见问题
└─ .env                      # 预生成好（含随机口令 + 配套 MODEL_SECRET）
```

接收方只要：装 Docker Desktop → 双击 `deploy\一键启动.cmd`。
脚本发现同目录有 `minepage-image*.tar.gz` 就先 `docker load`，不需要联网构建。

> `.env` 里是口令，别把包公开；真要公开就把 `.env` 去掉，让对方首次运行时生成。

---

## 7. 常见问题

**Docker 没启动 / `docker info` 报错**
启动 Docker Desktop，等托盘图标变绿再运行脚本。

**端口 3000 被占用**
```bash
APP_PORT=13000 ./deploy/deploy.sh          # Linux/macOS
$env:APP_PORT=13000; .\deploy\deploy.ps1   # Windows
```

**拉镜像很慢 / 超时**
配镜像加速（Linux 改 `/etc/docker/daemon.json`，Windows 在 Docker Desktop → Settings → Docker Engine）：

```json
{ "registry-mirrors": ["https://mirror.ccs.tencentyun.com"] }
```

**日志里说数据库连不上**
`docker compose logs db` 看数据库；最常见是首次初始化没结束就重启过容器，
`docker compose down -v` 清卷重来即可（演示数据会重新导入）。

**页面能打开，但 agent 说没有 API Key**
`.env` 的 `MODEL_SECRET` 与演示数据里那份密文不配对了（换过 secret？）。
改回原来的 `MODEL_SECRET`，或者登录后台重新填一次 key。

**中文乱码 / 时间不对**
容器里已设 `TZ=Asia/Shanghai`、MySQL 用 `utf8mb4`；如仍有问题，检查是否用了
`mysql:8.4` 之外的镜像覆盖了字符集参数。

---

## 8. 和「本地开发」有什么区别

| | 本地开发 | 容器部署 |
|---|---|---|
| 启动 | `npm start` | `./deploy/deploy.sh` |
| 数据库 | 自己装 MySQL，`.env` 填连接串 | 容器自带，只在 compose 内网可见 |
| 管理员 | `ADMIN_PASSWORD` 或随机生成 | 脚本生成并打印 |
| 演示数据 | 无 | 首次启动自动导入 |
| 状态 | 代码目录 | 全部在 Docker 卷里 |
