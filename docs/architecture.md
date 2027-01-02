# MinePage 架构说明（面向对象重构）

本文以当前工作区代码为准，说明重构后的分层、核心类与单例、依赖方向、关键流程和验证方式。应用代码（`lib/`、`server.js`、`public/*.js` 与各 HTML 内联脚本）的行为已归入类方法；旧的函数名兼容导出已删除。`scripts/` 是测试与运维脚本，不属于运行时分层，也不要求类化。

## 1. 分层架构

- **表现层**：`public/*.html` 的页面内联控制器，以及复用的 `public/app.js`（`window.MP`）和 `public/studio.js`。
- **HTTP 层**：`server.js` 的组合根 `MinePageServer`，加上 `lib/http/` 中的请求/响应/鉴权/静态资源辅助类和 10 个控制器。
- **领域服务层**：`lib/` 根目录的站点、用户、社交、硬币、验证码、封面、轮播等服务和基础设施类，以模块单例协作。
- **Agent 子系统**：`lib/agent/` 中模型注册、提示词、压缩、LangGraph 图、工具、任务、事件轨迹、快照和 MySQL checkpoint。
- **MCP 子系统**：`lib/mcp/` 中密钥服务、工具目录和手写 JSON-RPC 运行时。
- **数据层**：`lib/db.js` 的 `Database` 单例持有 `mysql2/promise` 连接池，所有业务 SQL 最终经它访问 MySQL 8。`lib/config.js` 是纯配置常量模块，`lib/env.js` 在启动最前面载入 `.env`。

```mermaid
flowchart TB
  UI["表现层<br/>public 页面控制器 + app.js + studio.js"]
  SERVER["HTTP 层<br/>MinePageServer + lib/http"]
  DOMAIN["领域服务层<br/>lib 根模块单例"]
  AGENT["Agent 子系统<br/>lib/agent"]
  MCP["MCP 子系统<br/>lib/mcp"]
  DB["数据层<br/>Database（db）"]
  MYSQL[("MySQL 8")]
  UI -->|"fetch /api/*、/mcp"| SERVER
  SERVER --> DOMAIN
  SERVER --> AGENT
  SERVER --> MCP
  AGENT --> DOMAIN
  MCP --> DOMAIN
  DOMAIN --> DB
  AGENT --> DB
  MCP --> DB
  DB --> MYSQL
```

## 2. 核心类、单例与职责

下表中的文件路径相对仓库根。单例列的“—”表示该模块不导出单例：HTTP 类由 `MinePageServer` 创建，部分 Agent 组件在自己的类内部按需缓存 `MySqlSaver`。除类之外，模块还保留 `SITE_TAGS`、`MODES`、`TASK_STATUS`、上限常量、错误类等数据/类型导出。

### 2.1 启动、HTTP 与控制器

| 类 | 单例/实例 | 文件 | 职责 |
|---|---|---|---|
| `MinePageServer` | `server`（默认导出） | `server.js` | 组合根：创建 HTTP 辅助类与控制器、登记路由表、启动监听、初始化数据、处理退出与进程级异常日志。 |
| `ResponseWriter` | — | `lib/http/ResponseWriter.js` | JSON、HTML、重定向、gzip、会话 Cookie、zip 下载、ETag/304 等响应输出。 |
| `RequestBodyReader` | — | `lib/http/RequestBodyReader.js` | 按上限读取 JSON、原始字节和文件请求体，超限时经 `ResponseWriter` 返回错误。 |
| `AuthGuard` | — | `lib/http/AuthGuard.js` | 解析会话 Cookie、取当前有效用户、判断站点可见性所需的作者身份，提供 `requireLogin` / `requireAdmin`。 |
| `StaticAssetServer` | — | `lib/http/StaticAssetServer.js` | 发送 `public/` 页面与静态资源，查 MIME、拼错误提示页。 |
| `PageController` | `server.pages` | `lib/http/PageController.js` | 页面路由：发现页、登录/设置/账号/站点/创作页、创作者主页与观看页的登录态分流和静态页面下发。 |
| `AccountController` | `server.account` | `lib/http/AccountController.js` | 当前用户、注册登录、登出、验证码、找回/改密、改用户名、简介和注销账号。 |
| `SiteController` | `server.sites` | `lib/http/SiteController.js` | “我的站点”、单页上传、文件增删改查、草稿与发布、ZIP 发布、元信息、删除、导出、封面；提供 `ownDraftOrRespond` 和上传限制。 |
| `SiteContentController` | `server.content` | `lib/http/SiteContentController.js` | 用户空间页面与站点文件、入口页识别、版本预览、Range/gzip；对 HTML/SVG/XML 等可执行文档加沙箱 CSP。 |
| `AgentController` | `server.agent` | `lib/http/AgentController.js` | 工作区会话/消息/附件/版本/工具接口；校验模型与配额，创建任务后在后台执行 `runAgentTask`。 |
| `DiscoverController` | `server.discover` | `lib/http/DiscoverController.js` | 发现流、收藏榜、创作者主页数据、用户社交数据/关注名单/搜索；提供 `tagLabelOf`。 |
| `SocialController` | `server.social` | `lib/http/SocialController.js` | 站点统计、点赞、投币、评论、收藏、关注等社区互动接口。 |
| `NotificationController` | `server.inbox` | `lib/http/NotificationController.js` | 通知、浏览历史、收藏列表与收藏夹、私信接口。 |
| `AdminController` | `server.admin` | `lib/http/AdminController.js` | 后台用户与站点管理、轮播位、模型配置管理，以及公开轮播列表。 |
| `McpController` | `server.mcp` | `lib/http/McpController.js` | `/mcp` 与 `/mcp/<key>` 运行时入口，以及登录态下的 MCP 密钥管理接口。 |

### 2.2 领域服务与基础组件

| 类 | 单例 | 文件 | 职责 |
|---|---|---|---|
| `Database` | `db` | `lib/db.js` | MySQL 连接池的惰性创建、幂等建表/补列/回填、`get/all/run/exec`、同连接事务、唯一键错误识别与关闭。 |
| `AuthService` | `authService` | `lib/auth.js` | scrypt 密码哈希/校验、随机会话 token、Cookie 解析/构造、邮箱格式判断。会话行由 `UserService` 持久化。 |
| `NameValidator` | `nameValidator` | `lib/names.js` | 站名与用户名格式、保留字校验，返回统一校验结果。 |
| `AddressingService` | `addressing` | `lib/addressing.js` | 用户名/站名与公开访问地址、观看地址、创作者主页地址之间的唯一映射。 |
| `Clock` | `clock` | `lib/clock.js` | 按 UTC+8 计算自然日 key，供签到等按日归属的业务共用。 |
| `UserService` | `userService` | `lib/users.js` | 用户查询/创建/资料与密码修改、封禁、会话读写与清理、管理员种子；注册和赠币在同一事务。 |
| `SiteService` | `siteService` | `lib/sites.js` | 站点、文件、草稿/发布、ZIP 发布、会话线程和旧对话消息的数据操作；站点配额与存储预算守卫。 |
| `SocialService` | `socialService` | `lib/social.js` | 浏览、赞、评论、收藏夹、关注、通知、历史、私信，以及发现流、收藏榜、创作者主页聚合查询。 |
| `CoinService` | `coinService` | `lib/coins.js` | 硬币流水与余额、注册赠币、每日签到、投币、按流水推导站点配额、兑换配额。 |
| `VerificationService` | `verificationService` | `lib/verification.js` | 邮箱验证码的生成、哈希入库、发信、冷却、错误次数限制和一次性消费。 |
| `CoverService` | `coverService` | `lib/covers.js` | 嗅探图片类型、校验封面并读写 `site_covers`。 |
| `BannerService` | `bannerService` | `lib/banners.js` | 首页轮播位的公开查询、数量限制、增删改。 |
| `Mailer` | `mailer` | `lib/email.js` | 按 SMTP 配置发信；未配置时明确进入控制台输出的开发模式。 |
| `ZipParser` | `zipParser` | `lib/zip.js` | 零第三方依赖解析 stored/deflate ZIP，限制条目数、单条与累计解压字节。 |
| `ZipWriter` | `zipWriter` | `lib/zip-writer.js` | 零第三方依赖打包 ZIP（deflate/stored、UTF-8 路径、目录条目），供整站导出。 |
| `EnvLoader` | 模块内 `new EnvLoader().load()`，另导出 `envLoadedCount` | `lib/env.js` | 在 `config.js` 求值前读取 `.env`，不覆盖已有环境变量。 |

`lib/config.js` 保持纯常量模块，不为了 OO 形式把配置包成类；`lib/agent/graph-state.js` 同时保留状态定义数据与 `AgentGraphState` 静态 reducer。

### 2.3 Agent 子系统

| 类 | 单例 | 文件 | 职责 |
|---|---|---|---|
| `ModelRegistry` | `modelRegistry` | `lib/agent/models.js` | 启动时从 `agent_models` 载入/种子模型，解析默认/压缩模型与 API Key，后台增删改、探测与模式能力查询。 |
| `SecretVault` | `secretVault` | `lib/agent/crypto.js` | 用环境变量 `MODEL_SECRET` 派生密钥，以 AES-256-GCM 加密/解密模型 API Key 并提供掩码。 |
| `LlmError`、`LlmErrorCodes` | — | `lib/agent/errors.js` | 统一模型错误码；`LlmErrorCodes.isRetryable` 判断错误是否可重试。 |
| `TokenEstimator` | `tokenEstimator` | `lib/agent/tokens.js` | 估算中英文、代码和消息的 token，计算上下文可用预算。 |
| `PromptBuilder` | `promptBuilder` | `lib/agent/prompt.js` | 生成 system prompt，并把历史消息按 token 预算裁剪成模型输入。 |
| `ThreadCompactor` | `threadCompactor` | `lib/agent/compact.js` | 规划长会话压缩、调用压缩模型生成摘要、读写 `agent_threads` 的摘要与水位线。 |
| `ReasoningFetch` | `reasoningFetch` | `lib/agent/reasoning-fetch.js` | 包装 `fetch`，把网关的 `reasoning` 字段归一为 `reasoning_content`，并处理中止时的流收尾。 |
| `AgentGraphState`、`AgentGraphFactory` | `agentGraphFactory` | `lib/agent/graph-state.js`、`lib/agent/graph.js` | 前者定义 graph 状态注解与 reducer，后者用注入的 agent/tools 节点、步数上限和 checkpointer 拼装并编译 `START → agent ⇄ tools → END`。 |
| `AgentNodeFactory` | `agentNodeFactory` | `lib/agent/nodes.js` | 构造模型节点与工具节点：流式调用、重试、净化消息、折叠工具结果、逐个执行工具并生成 `ToolMessage`。 |
| `AgentRunner` | `agentRunner` | `lib/agent/loop.js` | 一轮 Agent 的入口 `runAgent`：选择模型、构建图、空闲/取消信号、步数与收尾文案；按需创建并缓存 `MySqlSaver`。 |
| `AgentToolError`、`AgentToolkit` | `agentToolkit` | `lib/agent/tools.js` | 注册并执行 `list_files`、`read_file`、`write_file`、`delete_file`、`update_meta`，做路径/内容校验和预算检查。 |
| `TaskStore` | `taskStore` | `lib/agent/task.js` | `agent_tasks` 与 `agent_task_events` 的创建、进度/事件落库、成功/失败/取消状态、每日额度、重启回收与清理。 |
| `TraceService` | `traceService` | `lib/agent/trace.js` | 把 v1/v2 事件流归一并派生执行过程视图（轮次、块、片段、工具、耗时），不访问数据库或 DOM。 |
| `SnapshotService` | `snapshotService` | `lib/agent/snapshot.js` | 站点状态点快照的 full/delta 提交、版本列表、解析、文件预览、回滚，以及当前指针/脏标记。 |
| `HistoryReader` | `historyReader` | `lib/agent/history.js` | 从 LangGraph checkpoint 反读会话或整站历史，转成前端使用的消息形状；按需缓存 `MySqlSaver`。 |
| `ThreadLifecycle` | `threadLifecycle` | `lib/agent/thread-lifecycle.js` | 把删除会话/站点与清理 checkpoint、任务记录绑定，拼接与运行期一致的 checkpoint thread_id。 |
| `RunningRegistry` | `runningRegistry` | `lib/agent/running.js` | 进程内维护 `taskId → AbortController`，提供取消句柄与运行数查询，结束时反注册。 |
| `AttachmentStore` | `attachmentStore` | `lib/agent/attachments.js` | 图片附件的文件头类型/尺寸嗅探、sha256 去重、账户配额、读写与图片消息部件转换。 |
| `MySqlSaver` | — | `lib/agent/checkpoint-mysql.js` | 继承 `BaseCheckpointSaver`，实现 `getTuple/list/put/putWrites/deleteThread`，经 `JsonPlusSerializer` 序列化后写入两张 checkpoint 表。 |

### 2.4 MCP 子系统

| 类 | 单例 | 文件 | 职责 |
|---|---|---|---|
| `McpTokenService` | `mcpTokens` | `lib/mcp/tokens.js` | 生成与哈希 MCP 密钥、列表/吊销、按哈希鉴权、更新最后使用时间并联动封禁状态。 |
| `McpToolError`、`McpToolCatalog` | `mcpTools`（另导出 `MCP_TOOLS`、`MCP_INSTRUCTIONS`） | `lib/mcp/tools.js` | 10 个 MCP 工具的描述符、输入校验与 backend；只操作密钥主人自己的站点，复用 `SiteService`、`NameValidator`、`AddressingService`。 |
| `McpServer` | `mcpServer` | `lib/mcp/server.js` | 手写 Streamable HTTP 的 JSON-RPC：提取 Bearer/path 密钥、初始化与协议版本协商、分发工具调用、映射中英文错误。 |

### 2.5 表现层：共享脚本与页面控制器

| 类 | 单例/入口 | 文件 | 职责 |
|---|---|---|---|
| `IconRenderer`、`TextFormatter`、`Toast` | IIFE 内实例 | `public/app.js` | 内联 SVG 图标、文本/时间/数字格式化和轻提示。 |
| `ApiClient`、`Session`、`Preferences` | IIFE 内实例 | `public/app.js` | 浏览器请求封装、登录用户状态与偏好读写。 |
| `SearchHistory`、`SearchDropdown`、`Topbar` | IIFE 内实例 | `public/app.js` | 顶栏渲染、搜索历史与下拉交互。 |
| `CoverLoader`、`SiteCardRenderer` | IIFE 内实例 | `public/app.js` | 站点卡片渲染、自定义封面与实时首屏封面加载。 |
| `StudioApi` | IIFE 内实例 | `public/studio.js` | 工作区草稿、消息、任务与附件等 API 的封装。 |
| `LiveCover`、`CoverPool` | IIFE 内实例 | `public/studio.js` | 实时封面 iframe 的观察与有限池复用。 |
| `AskDialog`、`PromptDialog`、`UiDialogs`、`PublishDialog`、`ImageViewer`、`ListSheet`、`AutoGrower`、`UiHelpers`、`ImageNormalizer` | IIFE 内实例/按需创建 | `public/studio.js` | 对话框、发布面板、图片查看与归一化、列表弹出层、输入框自增高及界面辅助。 |
| `MessageRenderer`、`TraceRenderer`、`LiveTrace`、`StreamingMessage`、`AgentStreamRenderer` | IIFE 内实例/按需创建 | `public/studio.js` | 消息气泡、执行过程视图、实时流式回复与任务取消 UI。 |
| `AccountPage`、`ForgotPasswordPage`、`LoginPage`、`McpTokensPage` | 页面入口 `new XxxPage().init()` | `public/account.html`、`forgot.html`、`login.html`、`mcp.html` | 账号资料（含邮箱验证码改密）、找回密码、登录注册与 MCP 密钥。 |
| `DiscoverPage`、`BannerCarousel`、`UserProfilePage`、`ViewPage`、`SitesPage`、`SiteEditorPage`、`StudioNewPage`、`FavoritesPage`、`WatchHistoryPage`、`NotificationsPage`、`MessagesPage` | 页面入口 `new XxxPage().init()` | 对应 `public/discover.html`、`user.html`、`view.html`、`sites.html`、`site.html`、`studio-new.html`、`favorites.html`、`history.html`、`notifications.html`、`messages.html` | 发现与轮播、创作者主页、观看页、站点管理、单页编辑、创作入口、收藏/历史/通知/私信。 |
| `WorkspacePage`、`CodeEditor`、`PreviewController`、`ConversationController` | `WorkspacePage` 为页面入口，其余为页内控制器 | `public/workspace.html` | 工作区总控、代码编辑、实时/历史预览、对话与模型选择。 |
| `AdminPage`、`AdminUi`、`AdminUsersPanel`、`AdminSitesPanel`、`AdminModelsPanel`、`AdminBannersPanel` | 页面入口 `new AdminPage().init()`，分面板组合 | `public/admin.html` | 后台壳与用户、站点、模型、轮播四个面板。 |

`public/app.js` 与 `public/studio.js` 在 IIFE 内组装实例，通过 `window.MP` 暴露原有签名；页面控制器在脚本末尾 `new XxxPage().init()`。`public/index.html` 是纯跳转页，没有控制器类。

## 3. 依赖方向与组合根

`MinePageServer` 是进程内唯一的 HTTP 组合根，构造顺序与注入内容如下：

- **HTTP 基础设施**：`response = new ResponseWriter()`；`body = new RequestBodyReader({ response })`；`auth = new AuthGuard({ response })`；`assets = new StaticAssetServer({ response })`。
- **控制器注入**：`pages({response, auth, assets})`、`account({response, body, auth})`、`sites({response, body, auth})`、`agent({response, body, auth, sites})`、`discover({response, auth})`、`social({response, body, auth, discover})`、`inbox({response, body, auth, discover})`、`admin({response, body, auth})`、`mcp({response, body, auth})`、`content({response, auth, assets})`。
- **控制器之间只有两条真实依赖**：`AgentController → SiteController`（复用 `ownDraftOrRespond` 做草稿归属校验并返回响应）和 `SocialController`、`NotificationController → DiscoverController`（复用 `tagLabelOf`）。其余跨控制器协作不存在。
- **路由是薄适配器**：`constructor` 里的 `routes` 每项为 `[method, RegExp, (...args) => this.controller.handleX(...args)]`；路径匹配和方法判断在 `MinePageServer.handleRequest`，业务校验和响应在控制器方法。

领域服务、Agent、MCP 的单例由使用方直接 `import`，不经过 `MinePageServer` 注入。实际方向是：领域模块依赖 `db`、`config` 和少量对等单例（如 `UserService → CoinService/AuthService/NameValidator`、`SiteService → CoinService`、`SocialService → CoinService`、`VerificationService → Mailer`）；Agent 依赖 `db` 与领域服务（如 `AgentToolkit → SiteService`、`SnapshotService → SiteService`）；MCP 工具依赖领域服务；没有领域/Agent/MCP 模块反向导入 `lib/http/` 或 `server.js`。表现层只经浏览器请求访问后端，不导入服务端模块。

模块入口在 `server.js` 末尾：先 `const server = new MinePageServer(); server.start();`，再 `export default server`。`lib/env.js` 必须是 `server.js` 的第一个 import，保证后面的 `config.js` 能看到 `.env` 写入的变量。

## 4. 关键流程

### 4.1 HTTP 请求生命周期

1. `MinePageServer.start()` 用 `http.createServer` 注册箭头回调；回调调用 `this.handleRequest(req, res)`，其 Promise 拒绝时记录日志，未发送响应头则经 `ResponseWriter.sendJson` 回 500，否则结束响应。
2. `handleRequest` 解析 pathname；`GET /favicon.ico` 直接 204。随后按顺序匹配 `routes` 的“方法 + 正则”，把捕获组交给对应控制器方法。
3. 控制器先做能力检查：需要登录/管理员时调 `AuthGuard`；需要请求体时调 `RequestBodyReader`；校验输入后调用领域/Agent/MCP 单例，最后用 `ResponseWriter` 输出 JSON、HTML、文件或重定向。未登录时辅助类可直接写出 401/403，控制器返回即可。
4. 平台路由都没命中时：`/mcp` 或 `/mcp/*` 的非 POST 请求显式回 405；`GET /<前缀>/<用户名>` 与 `GET /<前缀>/<用户名>/<站名>/*` 分别交给 `PageController.handleUserPage` 和 `SiteContentController.handleSite`；其余回 404 提示页。
5. 用户站点文件响应在 `SiteContentController.serveSiteFile` 统一加 `X-Content-Type-Options: nosniff`、Range/gzip 与 `SiteContentController.SANDBOX_CSP`（`sandbox ...`，不含 `allow-same-origin`）；版本预览走同一输出路径。
6. 启动完成后的 `onListening` 依次清理过期会话、把残留运行任务标失败并回收孤儿任务（孤儿任务清理每 6 小时再跑一次）、写入/载入模型注册表、按需创建默认管理员；初始化失败打印原因并退出。`SIGINT/SIGTERM` 经 `shutdown` 关闭 HTTP 服务并调用 `db.closeDb()`。

### 4.2 Agent 运行、工具循环与 MySQL checkpoint

1. 工作区发消息命中 `AgentController.handleSiteMessageAdd`：鉴权、校验内容/附件、定位或创建会话，拒绝同会话已有运行中任务，解析启用的模型与工具能力并检查每日额度。之后 `taskStore.createTask` 落任务行，`setImmediate` 调 `runAgentTask`，HTTP 立即回 202 和 `taskId`（消息与模型信息也在响应里）。
2. `runAgentTask` 把任务标为运行中，必要时用 `HistoryReader` + `ThreadCompactor` 压缩旧历史并取得摘要，然后调用 `agentRunner.runAgent`；运行期实时把思考/正文/工具进度写入 `agent_tasks`、`agent_task_events`，供前端轮询。
3. `AgentRunner.runAgent` 经 `ModelRegistry`、`SecretVault` 取得模型与 Key，创建 `ChatOpenAI`（`ReasoningFetch` 负责字段兼容），拼出本轮新增消息；图线程 ID 为 `site-<siteId>-thread-<threadId>`。它读取一次旧 checkpoint 判断是否需要 system prompt，再让 `AgentNodeFactory` 生成节点、`AgentGraphFactory` 编译图，`MySqlSaver` 作为 checkpointer，执行 `invoke({ messages, steps: 0 }, config)`。
4. **agent 节点**：首次或尚无 system 消息时注入提示词，净化非法消息序列并折叠过长工具结果；流式调模型，先发 reasoning 后发正文，增量经回调和事件流出。可重试错误仅在尚未向用户输出内容且未被取消时重试（最多 2 次）；空闲看门狗在长时间无 chunk/工具活动时 abort。节点返回 AI 消息、步数、用量、reasoning 与 `finish`。
5. **图的条件边与 tools 节点**：`finish` 已置位、没有 `tool_calls`，或 `steps >= AGENT_MAX_STEPS` 时结束；否则进入 tools。tools 节点逐个调用 `AgentToolkit.runAgentTool`，每个调用受 `AGENT_TOOL_TIMEOUT_MS` 限制，业务错误封装为带 `error` 的 `ToolMessage` 回灌模型，同时发出 `tool_start`/`tool_end` 与进度回调；完成后走边回到 agent，形成工具循环。
6. **checkpoint**：LangGraph 在 superstep 边界调 `MySqlSaver.put`/`putWrites`，需要恢复时调 `getTuple`/`list`。`JsonPlusSerializer` 负责还原消息/Map 等类型，`MySqlSaver.pack` 以 `<type>\n<base64>` 写入 `agent_checkpoints`、`agent_checkpoint_writes`。checkpoint 是 Agent 对话历史的唯一来源，`HistoryReader` 从中还原前端消息。
7. **取消与收尾**：`RunningRegistry` 为任务保存 `AbortController`，用户点停止只 abort；`AgentRunner` 捕获中止后返回带中文说明的结果并发出 `turn_end`。`runAgentTask` 先刷完事件与部分回复，再在有成功工具调用时调用 `snapshotService.commitVersion`（用户中止也提交已改文件的状态点）；随后 `finishTask`/`cancelTask`/`failTask`，最终在 `finally` 反注册任务。版本超限时 `markDirty` 并让界面知道没有可回退版本。
8. **生命周期清理**：`ThreadLifecycle` 删除会话时先删 checkpoint、再删该会话任务记录、最后删会话行；删站点时清理其各会话 checkpoint 与站点任务，避免留下无主数据。

### 4.3 事务与存储预算

`Database.withTransaction(callback)` 从连接池取同一连接，`beginTransaction` 后向回调传入只含 `get/all/run` 的 `tx`；正常返回则 `commit`，任一步抛错则 `rollback`，最后在 `finally` 释放连接。事务边界由业务方法自己声明，并非覆盖所有写入的 Unit of Work：

- **账号与硬币**：`UserService.createUser` 把建号与 `CoinService.grantRegisterBonus(tx)` 放在同一事务；`CoinService` 的签到、投币、配额兑换在事务内更新余额并写流水，依赖行锁、条件更新和 `UNIQUE(user_id, reason, ref)` 防重复/超扣。
- **站点原子操作**：`publishDraftSite` 在事务内锁草稿行、检查文件与 HTML 入口、翻为 `active`；`publishSiteZip` 把建站、逐条校验/写入文件、累计预算和状态翻转放在同一事务，抛错时整体回滚（容量不足的单个条目按 `skipped` 记录）；`publishDraft` 在一个事务内创建新正式站并复制草稿文件，同时用传入的 `tx` 计算配额，草稿本身保留。
- **跨服务一致性**：需要同一快照的调用把 `tx` 显式传入，`assertStorageBudget` 支持这种事务查询，`publishDraft` 实际向 `coinService.siteQuota(ownerId, tx)` 传入；普通单条写入（如单独 `createSite`、`upsertSiteFile`、`updateSiteHtml`、社交互动）走各自方法内的语句，不强行塞进大事务。多文件上传跨多个 HTTP 请求，靠“草稿对外不可见 + 最后事务发布”保证不会出现半个上线站点。
- **预算判定**：`SiteService.storageBudgetViolation` 是纯计算，`assertStorageBudget(q, ...)` 负责取数和抛 `STORAGE_EXCEEDED`。设 `siteAfter = siteNow - oldBytes + incomingBytes`，`userAfter = otherSitesNow + siteNow - oldBytes + incomingBytes`；只有“写入后越过上限且比写入前更大”才拒绝，因此存量已超限的站点仍可换入同样大或更小的文件，任何增量都被拒。`siteNow` 对多页站只认 `site_files` 总量（无文件时才认 `sites.size`），`otherSitesNow` 排除本站，不能把 `sites.size` 与文件再加一遍。
- **共用入口**：单页上传（`createSite`）、单页 HTML 覆盖（`updateSiteHtml`）、HTTP 文件上传与手动编辑（`SiteController.handleSiteFileUpload` 预检）、Agent `write_file`（`AgentToolkit.runWriteFile`）、MCP `write_file`（`McpToolCatalog`）都走同一守卫；ZIP 在 `publishSiteZip` 事务循环中按“本站当前累计 + 其他站总量”逐条判定，被容量刷掉的条目记入 `skipped`，全部未写入时按原因回滚。

## 5. 面向对象约定

- **行为只在类方法中**：实例方法、静态方法或 `#private` 方法承载业务；模块顶层只留 import、类声明、常量/错误类导出、单例创建和启动调用。跨模块调用使用 `singleton.method(...)`，不再有旧函数名包装导出。
- **单例明确导出**：形如 `export class XxxService { ... }` + `export const xxxService = new XxxService();`；`Database`、`AddressingService`、`Clock` 等沿用各自约定的单例名。无状态或轻状态的请求数据作为方法参数传入。
- **数据/常量模块保留**：`lib/config.js` 继续导出环境变量驱动的上限、配额和超时；`SITE_TAGS`、`MODES`、`TASK_STATUS`、`PURPOSES`、`AgentState`、`NODE` 等继续作为常量/数据导出。只把“行为”迁进类，不把配置或枚举强行改写为有实例的对象。
- **第三方回调是适配器例外**：Node `http.createServer` 回调、路由箭头、`process.on` 监听、定时器、LangGraph 节点/条件边闭包、`fetch` 包装适配器、浏览器 DOM/ResizeObserver/定时器回调必须接收函数，因此允许箭头函数或 `bind`；它们应转调类方法（如路由 `(...args) => this.pages.handleX(...args)`）或作为类方法返回的节点闭包存在，不应在顶层另起业务函数。
- **前端经典脚本约束**：`app.js`、`studio.js` 用 IIFE 包住类与实例，经 `window.MP` 的绑定适配器暴露原 API；HTML 内联脚本保留原位，状态是页面类字段，启动统一为 `new XxxPage().init()`。这样不引入构建步骤，也不改变脚本加载顺序。

本地静态检查脚本 `.workbuddy/refactor/oo-check.mjs`（被 `.gitignore` 排除，不属于应用或部署包）用 Acorn 解析 `lib/**/*.js`、`public/*.js`、`server.js` 以及 `public/*.html` 内联脚本（跳过 `config.js`），检查顶层函数声明/顶层函数变量及顶层 IIFE。重构后实测：`scanned 73 JS units + HTML inline scripts; classes=110, top-level free functions=0`。这证明应用代码中没有顶层自由函数；第三方回调和方法体内函数表达式不在检查目标内。

## 6. 如何验证

`package.json` 只有 `start`、`dev`、`smoke`、`smoke:coin` 四个脚本；单元测试、上传页/MCP/ZIP 回归没有 npm 别名，按下面用 `node` 直接运行。涉及数据库的回归必须指向独立冒烟库 `MYSQL_DATABASE=minepage_smoke`，浏览器冒烟要先起冒烟服务并设 `BASE_URL`，详细环境变量见 [README](../README.md)。

```powershell
# 1) 语法检查：server.js + lib 下 54 个 JS + public 下 2 个共享 JS（本次实测 57 个全通过）
node --check server.js
Get-ChildItem lib -Recurse -Filter *.js | ForEach-Object { node --check $_.FullName }
node --check public/app.js; node --check public/studio.js

# 2) OO 静态检查（工作区有该本地脚本时；本次实测 classes=110、free=0）
node .workbuddy/refactor/oo-check.mjs

# 3) 9 个 DB-free 单元测试：不连接 MySQL、不启动 HTTP 服务（本次实测 9/9 通过）
node scripts/trace-merge-unit.mjs          # v1 补齐与去重
node scripts/trace-truncation-unit.mjs     # 截断字符串仍可解析
node scripts/empty-reply-unit.mjs          # 空回复/兼容网关消息判定
node scripts/task-selfsufficient-unit.mjs  # 任务行独立还原一组 UI
node scripts/trace-blocks-unit.mjs         # 块归并与流式顺序
node scripts/trace-segments-unit.mjs       # 思考/正文/工具分段顺序
node scripts/trace-unit.mjs                # deriveTrace 视图
node scripts/reasoning-fetch-abort-unit.mjs # 中止不泄漏 unhandledRejection
node scripts/trace-seq-race-unit.mjs       # 事件序号竞态

# 4) 接口冒烟（自拉临时服务，清空的是冒烟库）
npm run smoke

# 5) 浏览器/协议回归：均先按 README 准备冒烟库和服务
npm run smoke:coin                           # 投币页：无头 Edge，页面已存在且 viewer 不是作者
node scripts/upload-page-smoke.mjs           # 投稿页：无头 Edge + CDP，需要 BASE_URL
node scripts/mcp-smoke.mjs                   # MCP：主流程、隔离、吊销、封禁等模式
node scripts/zip-rollback-smoke.mjs          # ZIP 回滚与发布
```

语法检查只证明 ESM/经典脚本可解析；内联脚本的语法由 oo-check 的 Acorn 解析和浏览器冒烟覆盖。接口冒烟验证请求/响应契约，浏览器冒烟验证 DOM 交互，单元测试验证 Agent 轨迹/任务/流式等局部不变量，四类检查互相补充。

## 7. 设计取舍与已知限制

- **Service 单例 + 直接导入，而非完整依赖注入容器**：领域单例减少层层传参，适合课程项目的单进程部署；代价是模块间耦合通过 import 固化、单测不易替换协作者，组合根只统一装配 HTTP 层。`ModelRegistry`、`RunningRegistry` 还持有进程内状态，多进程/水平扩展前要重新设计。
- **面向对象在模块/服务/控制器层，不是实体对象映射**：没有 ORM、Repository 或领域实体，服务直接写 SQL，查询结果就是普通行对象；好处是 SQL 清晰、事务可控、零新增依赖，代价是 SQL 分散在多个服务、类型约束弱。事务中的 `tx` 能力有限，跨服务原子性靠调用者显式传 `tx`，漏传会在事务外执行而不自知。
- **存在 god-class 风险**：`SiteService`（约 970 行）、`SocialService`（约 880 行）聚合了较多职责，`AgentController` 超过千行，前端 `public/studio.js` 约两千行、`workspace.html` 也内嵌多控制器。它们已按领域拆文件并把行为收进类，但类本身仍偏大，后续可继续按用例拆成更小的协作者。
- **预算守卫不是并发预留**：普通 HTTP 文件写入与 Agent/MCP `write_file` 是“先查预算、再写库”，没有与写入处于同一事务或锁住用户维度；两个并发请求可能同时通过预检而使总量越过上限。ZIP 在事务内按本站累计，但跨站点的账户总预算仍未全局串行化。
- **checkpoint 清理非事务**：`MySqlSaver.deleteThread` 对 writes 和 checkpoints 两张表分别 `DELETE`，不在 `withTransaction` 内（尽管旁边注释提到事务）；中途失败可能留下孤儿行。`ThreadLifecycle` 对 checkpoint/任务清理失败采取记录后继续删会话，也是显式的取舍。
- **经典脚本与内联代码的取舍**：前端不用 ES module/打包器，保持零构建和原有加载顺序，但页面逻辑与 HTML 绑定更紧、复用和隔离测试成本更高；`window.MP` 上的绑定函数是给 DOM/旧调用方的适配层，不是第二套业务实现。
- **历史注释可能滞后**：部分文件头仍留有第一阶段“兼容导出未删”或旧 `server.js`/`llm.js` 的流程描述；判断当前调用关系请以实际 import、导出和本文列出的结构为准。
