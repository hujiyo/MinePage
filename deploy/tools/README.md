# 打包工具（只在出包时用一次，不属于运行时代码）

| 文件 | 作用 |
|---|---|
| `make-packaging-env.mjs` | 生成本次演示包专用的密钥材料：`MODEL_SECRET`、模型 key 的密文、演示账号口令哈希。写到 `deploy/packaging.env`（已在 .gitignore 里） |
| `export-demo-data.sh` | 从生产库导出「表结构 + 少量用户/站点」的小体积 dump，清洗掉真实邮箱、锁定演示账号口令。产物放到 `deploy/initdb/01-demo.sql.gz` |
| `make-bundle.mjs` | 生成 `dist/minepage-<版本>/`：源码 + 容器文件 + deploy 脚本 + 演示数据 + 已填好的 `.env` + `README.md`，并把找到的 `minepage-image*.tar.gz` 一起带进去 |
| `dump-env-key.mjs` | 从 `packaging.env` 里取某个键写到纯 ASCII 文件（PowerShell 5.1 读 UTF-8 中文会把换行吃掉，用它取密钥最稳） |

## 为什么需要它

课程要求的「一键启动」希望**起来就有内容、智能体能直接用**，同时**包里看不出 key**。
这两件事只能这样组合：

1. 用一把本次包专用的 `MODEL_SECRET` 加密模型 key；
2. 把密文写进演示库（`agent_models.api_key`），明文不落在任何文件里；
3. 部署时把同一把 `MODEL_SECRET` 写进 `.env`，应用启动解密 → agent 可用。

所以 `MODEL_SECRET` 一旦换了，演示库里那份密文就解不开（界面会显示「没有配置 API Key」）。
这就是为什么 `deploy/deploy.sh` 支持用环境变量预先指定 `MODEL_SECRET`。

`MODEL_SECRET` 本身在包里，属于**混淆而非保密**——真想安全，就换一个额度小、
能随时吊销的 key，别用主 key。文档里也这么写。

## 用法

### 1. 生成密钥材料（在 MinePage 目录下）

```bash
node deploy/tools/make-packaging-env.mjs
```

需要 `MinePage/.env` 里有 `LLM_API_KEY`（或直接用环境变量传）。
重复执行会沿用已有的 `MODEL_SECRET`，不会把旧包弄失效。

### 2. 导出演示数据（在能连 MySQL 的机器上，需要 sudo）

```bash
# 把 packaging.env 里的值传进去（脚本本身不读文件，避免把密钥写进命令行历史）
export DEMO_LOCKED_HASH='...' DEMO_ACCOUNT_HASH='...' MODEL_KEY_CIPHER='...'
SRC=minepage OUT=/tmp/minepage-demo.sql.gz bash deploy/tools/export-demo-data.sh

# 下载回来
scp 服务器:/tmp/minepage-demo.sql.gz deploy/initdb/01-demo.sql.gz
```

脚本做的事：建临时库 → 复制表结构 → 挑 36 个站点（12 个精选 + 24 个小的）及其所有者 →
清洗（邮箱改占位、口令哈希换成随机值、硬币清零、时间戳重排）→ 插入一条模型配置 →
导出并 gzip → 删临时库。

### 3. 出包

```bash
docker compose build
docker save minepage:0.1.0 mysql:8.4 | gzip > minepage-image.tar.gz

# 一条命令生成可发送的目录（镜像 tar 会自动带上）
node deploy/tools/make-bundle.mjs
```

产物在 `dist/minepage-<版本>/`，直接压成 zip 或整个文件夹发出去即可。
详见 [docs/DEPLOY.md](../../docs/DEPLOY.md)。
