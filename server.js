// server.js —— MinePage 服务入口与组合根 MinePageServer。
// HTTP 控制器与基础设施在 lib/http/ 下；对于领域服务、Agent、MCP
// 直接导入各自的类单例。这里只负责依赖组装、路由表、启动、shutdown 与兜底日志。

// 必须放在所有其他 import 之前：ESM 按声明顺序求值，
// 这个模块负责把 .env 里的变量塞进 process.env，
// 后面的 config.js 才能读到。生产环境用 systemd 的 EnvironmentFile，没有 .env 也无妨。
import './lib/env.js';
import http from 'node:http';
import { HOST, PORT, MYSQL_HOST, MYSQL_PORT, MYSQL_DATABASE, USER_SPACE_PREFIX } from './lib/config.js';
import { db } from './lib/db.js';
import { userService } from './lib/users.js';
import { modelRegistry } from './lib/agent/models.js';
import { secretVault } from './lib/agent/crypto.js';
import { taskStore } from './lib/agent/task.js';
import { ResponseWriter } from './lib/http/ResponseWriter.js';
import { RequestBodyReader } from './lib/http/RequestBodyReader.js';
import { AuthGuard } from './lib/http/AuthGuard.js';
import { StaticAssetServer } from './lib/http/StaticAssetServer.js';
import { PageController } from './lib/http/PageController.js';
import { AccountController } from './lib/http/AccountController.js';
import { SiteController } from './lib/http/SiteController.js';
import { AgentController } from './lib/http/AgentController.js';
import { SocialController } from './lib/http/SocialController.js';
import { DiscoverController } from './lib/http/DiscoverController.js';
import { NotificationController } from './lib/http/NotificationController.js';
import { AdminController } from './lib/http/AdminController.js';
import { McpController } from './lib/http/McpController.js';
import { SiteContentController } from './lib/http/SiteContentController.js';

export class MinePageServer {
  constructor() {
    // HTTP 基础设施（响应 / 请求体 / 鉴权 / 静态资源）
    this.response = new ResponseWriter();
    this.body = new RequestBodyReader({ response: this.response });
    this.auth = new AuthGuard({ response: this.response });
    this.assets = new StaticAssetServer({ response: this.response });

    // 领域控制器（依赖注入共享辅助类；跨控制器依赖只有显式这几处）
    this.pages = new PageController({ response: this.response, auth: this.auth, assets: this.assets });
    this.account = new AccountController({ response: this.response, body: this.body, auth: this.auth });
    this.sites = new SiteController({ response: this.response, body: this.body, auth: this.auth });
    this.agent = new AgentController({ response: this.response, body: this.body, auth: this.auth, sites: this.sites });
    this.discover = new DiscoverController({ response: this.response, auth: this.auth });
    this.social = new SocialController({ response: this.response, body: this.body, auth: this.auth, discover: this.discover });
    this.inbox = new NotificationController({ response: this.response, body: this.body, auth: this.auth, discover: this.discover });
    this.admin = new AdminController({ response: this.response, body: this.body, auth: this.auth });
    this.mcp = new McpController({ response: this.response, body: this.body, auth: this.auth });
    this.content = new SiteContentController({ response: this.response, auth: this.auth, assets: this.assets });

    // 用户空间前缀来自配置，路由用字符串拼出来，避免两处各写一遍 qwq
    this.prefixPattern = USER_SPACE_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    this.routes = [
  ['GET', /^\/$/, (...args) => this.pages.handleRoot(...args)],
  ['GET', /^\/upload$/, (...args) => this.pages.handleUploadPage(...args)],
  ['GET', new RegExp(`^\\/view\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/?$`), (...args) => this.pages.handleViewPage(...args)],
  ['GET', /^\/notifications$/, (...args) => this.pages.handleNotificationsPage(...args)],
  ['GET', /^\/favorites$/, (...args) => this.pages.handleFavoritesPage(...args)],
  ['GET', /^\/history$/, (...args) => this.pages.handleHistoryPage(...args)],
  ['GET', /^\/messages$/, (...args) => this.pages.handleMessagesPage(...args)],
  ['GET', /^\/login$/, (...args) => this.pages.handleLoginPage(...args)],
  ['GET', /^\/account$/, (...args) => this.pages.handleAccountPage(...args)],
  ['GET', /^\/sites$/, (...args) => this.pages.handleSitesPage(...args)],
  ['GET', /^\/new$/, (...args) => this.pages.handleStudioNewPage(...args)],
  ['GET', /^\/workspace\/([a-z0-9-]+)$/, (...args) => this.pages.handleWorkspacePage(...args)],
  ['GET', /^\/edit\/([a-z0-9-]+)$/, (...args) => this.pages.handleSiteEditPage(...args)],
  ['GET', /^\/admin$/, (...args) => this.pages.handleAdminPage(...args)],
  ['GET', /^\/settings$/, (...args) => this.pages.handleSettingsPage(...args)],
  ['GET', /^\/forgot$/, (...args) => this.pages.handleForgotPage(...args)],
  ['GET', /^\/_assets\/([a-zA-Z0-9._-]+)$/, (...args) => this.assets.handleAsset(...args)],

  // 部署探活：Docker healthcheck、一键启动脚本都靠它判断「服务真的起来了」。
  // 只做数据库 ping，不返回任何业务数据。
  ['GET', /^\/healthz$/, (...args) => this.health(...args)],

  ['GET', /^\/api\/me$/, (...args) => this.account.handleMe(...args)],
  ['GET', /^\/api\/discover$/, (...args) => this.discover.handleDiscover(...args)],
  ['GET', /^\/api\/rank\/favorites$/, (...args) => this.discover.handleFavoriteRank(...args)],
  ['GET', /^\/api\/banners$/, (...args) => this.admin.handleBannersPublic(...args)],
  ['GET', new RegExp(`^\\/api\\/u\\/([a-z0-9-]+)\\/profile$`), (...args) => this.discover.handleCreatorProfile(...args)],
  ['GET', /^\/api\/notifications$/, (...args) => this.inbox.handleNotificationsList(...args)],
  ['POST', /^\/api\/notifications\/seen$/, (...args) => this.inbox.handleNotificationsSeen(...args)],
  ['POST', /^\/api\/auth\/register$/, (...args) => this.account.handleRegister(...args)],
  ['POST', /^\/api\/auth\/login$/, (...args) => this.account.handleLogin(...args)],
  ['POST', /^\/api\/auth\/logout$/, (...args) => this.account.handleLogout(...args)],
  ['POST', /^\/api\/auth\/send-code$/, (...args) => this.account.handleSendCode(...args)],
  ['POST', /^\/api\/auth\/password$/, (...args) => this.account.handleChangePassword(...args)],
  ['POST', /^\/api\/auth\/forgot-password$/, (...args) => this.account.handleForgotPassword(...args)],
  ['POST', /^\/api\/auth\/reset-password$/, (...args) => this.account.handleResetPassword(...args)],

  ['POST', /^\/api\/account\/username$/, (...args) => this.account.handleAccountUsername(...args)],
  ['POST', /^\/api\/account\/password$/, (...args) => this.account.handleAccountPassword(...args)],
  ['POST', /^\/api\/account\/bio$/, (...args) => this.account.handleAccountBio(...args)],
  ['POST', /^\/api\/account\/delete$/, (...args) => this.account.handleAccountDelete(...args)],

  ['GET', /^\/api\/sites$/, (...args) => this.sites.handleMySites(...args)],
  ['POST', /^\/api\/upload$/, (...args) => this.sites.handleUpload(...args)],
  ['POST', /^\/api\/studio\/drafts$/, (...args) => this.sites.handleStudioDraftCreate(...args)],
  // 管理接口也带用户名：站名只在作者名下唯一，光凭站名定位不了
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)$`), (...args) => this.sites.handleSiteDetail(...args)],
  ['PUT', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)$`), (...args) => this.sites.handleSiteSaveHtml(...args)],
  ['PUT', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/meta$`), (...args) => this.sites.handleSiteSaveMeta(...args)],
  ['DELETE', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)$`), (...args) => this.sites.handleSiteDelete(...args)],
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/files$`), (...args) => this.sites.handleSiteFilesList(...args)],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/files$`), (...args) => this.sites.handleSiteFileUpload(...args)],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/zip$`), (...args) => this.sites.handleSiteZipUpload(...args)],
  // 多文件上传：先开草稿 → 逐个文件写 → 最后 publish 一次性上线（跨请求没有事务，
  // 只能靠 status 把「未传完的站」挡在对外访问之外）
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/draft$`), (...args) => this.sites.handleSiteDraft(...args)],
  // 同一个 /publish 承担两件事，靠 Content-Type 分流：
  //  - 无 body（投稿页把上传草稿切成上线）：handleSitePublish
  //  - JSON body（工作区把草稿发布成一张新的正式站，草稿保留）：handleSitePublishDraft
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/publish$`), (...args) => this.sites.handleSitePublishDispatch(...args)],
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/files\\/content$`), (...args) => this.sites.handleSiteFileContent(...args)],
  ['DELETE', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/files$`), (...args) => this.sites.handleSiteFileDelete(...args)],
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/messages$`), (...args) => this.agent.handleSiteMessagesList(...args)],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/messages$`), (...args) => this.agent.handleSiteMessageAdd(...args)],
  // 工作区会话：一个草稿下可以有多条对话
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/threads$`), (...args) => this.agent.handleThreadsList(...args)],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/threads$`), (...args) => this.agent.handleThreadCreate(...args)],
  ['PUT', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/threads\\/(\\d+)$`), (...args) => this.agent.handleThreadUpdate(...args)],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/threads\\/(\\d+)\\/compact$`), (...args) => this.agent.handleThreadCompact(...args)],
  ['DELETE', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/threads\\/(\\d+)$`), (...args) => this.agent.handleThreadDelete(...args)],
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/threads\\/(\\d+)\\/messages$`), (...args) => this.agent.handleThreadMessages(...args)],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/attachments$`), (...args) => this.agent.handleAttachmentUpload(...args)],
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/attachments\\/(\\d+)$`), (...args) => this.agent.handleAttachmentGet(...args)],
  // 改动快照与回滚
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/versions$`), (...args) => this.agent.handleVersionsList(...args)],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/versions\\/(\\d+)\\/restore$`), (...args) => this.agent.handleVersionRestore(...args)],
  // 整站导出
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/export$`), (...args) => this.sites.handleSiteExport(...args)],
  // agent 工具集：接模型之前也能手动验证工具是否好用
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/agent\\/tool$`), (...args) => this.agent.handleAgentToolRun(...args)],
  ['GET', /^\/api\/agent\/tools$/, (...args) => this.agent.handleAgentTools(...args)],
  ['GET', /^\/api\/agent\/tasks\/([A-Za-z0-9]+)$/, (...args) => this.agent.handleAgentTask(...args)],
  ['POST', /^\/api\/agent\/tasks\/([A-Za-z0-9]+)\/cancel$/, (...args) => this.agent.handleAgentTaskCancel(...args)],
  // 卡片自定义封面：GET 公开（卡片匿名可见），PUT/DELETE 走「作者或管理员」
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/cover$`), (...args) => this.sites.handleSiteCoverImage(...args)],
  ['PUT', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/cover$`), (...args) => this.sites.handleSiteCoverUpload(...args)],
  ['DELETE', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/cover$`), (...args) => this.sites.handleSiteCoverDelete(...args)],

  // 社区互动：站名只在作者名下唯一，所以公开接口一律带用户名
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/stats$`), (...args) => this.social.handleSiteStats(...args)],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/like$`), (...args) => this.social.handleSiteLike(...args)],
  ['DELETE', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/like$`), (...args) => this.social.handleSiteUnlike(...args)],
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/comments$`), (...args) => this.social.handleSiteCommentsList(...args)],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/comments$`), (...args) => this.social.handleSiteCommentAdd(...args)],
  ['DELETE', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/comments\\/(\\d+)$`), (...args) => this.social.handleSiteCommentDelete(...args)],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/favorite$`), (...args) => this.social.handleSiteFavorite(...args)],
  ['DELETE', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/favorite$`), (...args) => this.social.handleSiteUnfavorite(...args)],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/coin$`), (...args) => this.social.handleSiteCoin(...args)],
  ['GET', /^\/api\/coins$/, (...args) => this.social.handleCoinsSummary(...args)],
  ['POST', /^\/api\/coins\/quota$/, (...args) => this.social.handleCoinQuotaRedeem(...args)],
  ['POST', /^\/api\/users\/(\d+)\/follow$/, (...args) => this.social.handleUserFollow(...args)],
  ['DELETE', /^\/api\/users\/(\d+)\/follow$/, (...args) => this.social.handleUserUnfollow(...args)],
  ['GET', /^\/api\/users\/(\d+)\/social$/, (...args) => this.discover.handleUserSocial(...args)],
  ['GET', /^\/api\/users\/(\d+)\/follow-list$/, (...args) => this.discover.handleFollowList(...args)],
  ['GET', /^\/api\/users\/search$/, (...args) => this.discover.handleUserSearch(...args)],

  // 浏览历史 / 收藏夹 / 私信
  ['GET', /^\/api\/history$/, (...args) => this.inbox.handleHistoryList(...args)],
  ['POST', /^\/api\/history$/, (...args) => this.inbox.handleHistoryRecord(...args)],
  ['DELETE', /^\/api\/history$/, (...args) => this.inbox.handleHistoryClear(...args)],
  ['DELETE', /^\/api\/history\/([a-z0-9-]+)\/([a-z0-9-]+)$/, (...args) => this.inbox.handleHistoryDelete(...args)],
  ['GET', /^\/api\/favorites$/, (...args) => this.inbox.handleFavoritesList(...args)],
  ['POST', /^\/api\/favorites\/batch$/, (...args) => this.inbox.handleFavoritesBatch(...args)],
  ['GET', /^\/api\/favorite-folders$/, (...args) => this.inbox.handleFavoriteFolders(...args)],
  ['POST', /^\/api\/favorite-folders$/, (...args) => this.inbox.handleFavoriteFolderCreate(...args)],
  ['POST', /^\/api\/favorite-folders\/rename$/, (...args) => this.inbox.handleFavoriteFolderRename(...args)],
  ['DELETE', /^\/api\/favorite-folders$/, (...args) => this.inbox.handleFavoriteFolderDelete(...args)],
  ['GET', /^\/api\/messages$/, (...args) => this.inbox.handleConversations(...args)],
  ['GET', /^\/api\/messages\/(\d+)$/, (...args) => this.inbox.handleMessagesWith(...args)],
  ['POST', /^\/api\/messages\/(\d+)$/, (...args) => this.inbox.handleMessageSend(...args)],

  ['GET', /^\/api\/admin\/users$/, (...args) => this.admin.handleAdminUsers(...args)],
  ['POST', /^\/api\/admin\/users\/(\d+)\/status$/, (...args) => this.admin.handleAdminUserStatus(...args)],
  ['GET', /^\/api\/admin\/sites$/, (...args) => this.admin.handleAdminSites(...args)],
  ['POST', /^\/api\/admin\/sites\/(\d+)\/status$/, (...args) => this.admin.handleAdminSiteStatus(...args)],
  ['DELETE', /^\/api\/admin\/sites\/(\d+)$/, (...args) => this.admin.handleAdminDeleteSite(...args)],
  ['GET', /^\/api\/admin\/banners$/, (...args) => this.admin.handleAdminBanners(...args)],
  ['POST', /^\/api\/admin\/banners$/, (...args) => this.admin.handleAdminBannerCreate(...args)],
  ['PUT', /^\/api\/admin\/banners\/(\d+)$/, (...args) => this.admin.handleAdminBannerUpdate(...args)],
  ['DELETE', /^\/api\/admin\/banners\/(\d+)$/, (...args) => this.admin.handleAdminBannerDelete(...args)],

  // 后台：模型配置。id 里有 . 和 -，所以路径段用 [a-z0-9._-]+
  ['GET', /^\/api\/admin\/models$/, (...args) => this.admin.handleAdminModels(...args)],
  ['POST', /^\/api\/admin\/models$/, (...args) => this.admin.handleAdminModelSave(...args)],
  ['PUT', /^\/api\/admin\/models\/([a-z0-9._-]+)\/enabled$/, (...args) => this.admin.handleAdminModelToggle(...args)],
  ['PUT', /^\/api\/admin\/models\/([a-z0-9._-]+)\/default$/, (...args) => this.admin.handleAdminModelSetDefault(...args)],
  ['PUT', /^\/api\/admin\/models\/([a-z0-9._-]+)\/compact$/, (...args) => this.admin.handleAdminModelSetCompact(...args)],
  ['DELETE', /^\/api\/admin\/models\/([a-z0-9._-]+)$/, (...args) => this.admin.handleAdminModelDelete(...args)],

  // MCP：运行时用密钥，管理用登录态，两条路互不相交
  ['POST', /^\/mcp$/, (...args) => this.mcp.handleMcpPost(...args)],
  ['POST', /^\/mcp\/([A-Za-z0-9_-]+)$/, (...args) => this.mcp.handleMcpPostWithKey(...args)],
  ['GET', /^\/api\/mcp\/tokens$/, (...args) => this.mcp.handleMcpTokenList(...args)],
  ['POST', /^\/api\/mcp\/tokens$/, (...args) => this.mcp.handleMcpTokenCreate(...args)],
  ['POST', /^\/api\/mcp\/tokens\/(\d+)\/revoke$/, (...args) => this.mcp.handleMcpTokenRevoke(...args)],
    ];

    this.server = null;
  }

async handleRequest(req, res) {
  const { pathname } = new URL(req.url, 'http://internal');

  if (req.method === 'GET' && pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  for (const [method, pattern, handler] of this.routes) {
    if (req.method !== method) continue;

    const match = pathname.match(pattern);
    if (match) {
      await handler(req, res, match.slice(1));
      return;
    }
  }

  // MCP 只收 POST：其余方法明确回 405，免得掉进「用户站点」那条路变成误导性的 404
  if (pathname === '/mcp' || pathname.startsWith('/mcp/')) {
    res.writeHead(405, {
      Allow: 'POST',
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return;
  }

  // 平台自己的路由都没命中，最后才考虑用户空间
  if (req.method === 'GET') {
    // /<前缀>/<用户名> → 创作者主页（两段即主页，三段起是站点）
    const userSpace = pathname.match(new RegExp(`^\\/${this.prefixPattern}\\/([a-z0-9-]+)\\/?$`));
    if (userSpace) {
      await this.pages.handleUserPage(req, res);
      return;
    }

    // /<前缀>/<用户名>/<站名> 或 …/站内/相对/路径.css
    const m = pathname.match(new RegExp(`^\\/${this.prefixPattern}\\/([a-z0-9-]+)\\/([a-z0-9-]+)(\\/.*)?$`));
    if (m) {
      await this.content.handleSite(req, res, [m[1], m[2], m[3] ?? '']);
      return;
    }
  }

  this.response.sendHtml(res, 404, this.assets.messagePage('404', '这里什么都没有。'));
}

  /** GET /healthz：给容器健康检查用的最小探针。 */
  async health(req, res) {
    try {
      await db.get('SELECT 1 AS ok');
      this.response.sendJson(res, 200, { ok: true, db: 'up', uptime: Math.round(process.uptime()) });
    } catch (err) {
      // 库连不上时返回 503：让 healthcheck 判定为不健康，而不是假装正常
      this.response.sendJson(res, 503, { ok: false, db: 'down', message: err?.message ?? String(err) });
    }
  }

  /** 创建 HTTP 服务、注册进程级监听并开始监听端口。 */
  start() {
    this.server = http.createServer((req, res) => {
      this.handleRequest(req, res).catch((err) => {
        console.error('[error]', err);
        if (!res.headersSent) {
          this.response.sendJson(res, 500, { ok: false, message: '服务器出错了' });
        } else {
          res.end();
        }
      });
    });

    process.on('SIGINT', () => this.shutdown('SIGINT'));
    process.on('SIGTERM', () => this.shutdown('SIGTERM'));
    process.on('unhandledRejection', (reason) => this.handleUnhandledRejection(reason));
    process.on('uncaughtException', (err) => this.handleUncaughtException(err));

    this.server.listen(PORT, HOST, () => this.onListening());
    return this;
  }

shutdown(signal) {
  console.log(`\n收到 ${signal}，正在关闭…`);
  this.server.close(() => {
    db.closeDb();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

  /**
   * 兜底：别让一个漏网的异步异常把整个服务杀掉。
   *
   * 为什么必须有这道网：Node 15+ 的默认行为是 unhandledRejection **直接终止进程**。
   * 而这个进程同时承载着所有用户、所有正在跑的 agent 任务，一次「某个 SDK 内部
   * 把 promise 丢了」就足以让所有人的任务一起中断（真实发生过：agent 思考中
   * 点「停止」，reasoning-fetch 的流里漏出一个 AbortError，服务端整个退出，
   * 用户看到的就是「Server stopped」）。
   *
   * 策略：
   *   - 只记录，不退出。漏掉的 rejection 绝大多数是「已经没人关心的收尾动作」，
   *     让它自生自灭对在线服务更安全。
   *   - 保留完整堆栈，方便定位到底是谁漏的（上面这条就是靠它找到的）。
   */
  handleUnhandledRejection(reason) {
    const err = reason instanceof Error ? reason : new Error(String(reason));
    console.error('[unhandledRejection] 已忽略，服务继续运行:', err.name, '-', err.message);
    console.error(String(err.stack ?? '').split('\n').slice(1, 6).join('\n'));
  }

  /**
   * uncaughtException 的处理要更保守：同步抛出的异常可能已经把状态搞坏，
   * 继续跑有写坏数据的风险。这里**不直接退出**，但也只记录 ——
   * 因为这些几乎都来自第三方库的回调，不是我们的主流程。
   */
  handleUncaughtException(err) {
    console.error('[uncaughtException] 已忽略，服务继续运行:', err?.name, '-', err?.message);
    console.error(String(err?.stack ?? '').split('\n').slice(1, 6).join('\n'));
  }

  /** 端口监听后的初始化：清理过期数据、载入模型注册表、创建默认管理员并打印启动日志。 */
  async onListening() {
  try {
    const removed = await userService.deleteExpiredSessions();
    if (removed > 0) console.log(`清理了 ${removed} 条过期会话`);

    // 【2026-11 移除】这里原来有个 pruneDraftSites(24h)：按 updated_at 把
    // status='draft' 的站点整行 DELETE，一天一次。
    //
    // 为什么删掉：它删的**不是**它以为的东西。
    //   注释说「清理没传完就放弃的上传草稿」，但上传建站走 createSite() 不传 status，
    //   默认是 'active'；唯一会建 'draft' 的是工作台的 POST /api/studio/drafts，
    //   也就是用户在「新建对话」里真正在做的项目。
    //   于是这条清理的实际效果是：**用户 24 小时没碰的草稿项目，连同它的
    //   全部对话、agent_tasks、思维链记录一起被静默删除**。用户没设置过这个行为，
    //   也找不到任何开关 —— 表现就是「之前聊过的思维链凭空消失」。
    //
    // 为什么不改成「只删空站点」：仍然会误删「建了但还没写内容」的真实草稿，
    // 而且引入「什么算空」的判断本身就是新的误删风险。宁可让用户手动删。
    //
    // 配额这边是安全的：MAX_DRAFTS_PER_USER（默认 20，见 config.js）在
    // createSite() 里卡着，草稿建到上限会明确报错让人先删，不会无限堆积。

    // agent 任务：上次进程被杀时残留的「跑着」任务要标成失败，
    // 否则前端轮询会一直转圈等一个永远不会结束的任务
    const reaped = await taskStore.reapStaleTasks();
    if (reaped > 0) console.log(`回收了 ${reaped} 个中断的 agent 任务`);
    // 任务记录不再按时间清理：它存着「执行过程」面板的数据（思考/工具/耗时），
    // 要让过程随对话一起长期可见。这里只兜底清「会话已经不存在」的孤儿行。
    const prunedTasks = await taskStore.pruneTasks();
    if (prunedTasks > 0) console.log(`清理了 ${prunedTasks} 条找不到会话的孤儿任务`);
    setInterval(() => {
      taskStore.pruneTasks().catch((err) => console.error('[agent] 清理孤儿任务失败：', err?.message ?? err));
    }, 6 * 3600_000).unref();

    // 模型配置在数据库里：先灌种子（只在空表时），再把注册表载进内存。
    // 必须在这里、处理第一个请求之前完成，否则 resolveModel 会拿到空表。
    const seeded = await modelRegistry.seedModelsIfEmpty();
    if (seeded > 0) console.log(`已写入 ${seeded} 个内置模型配置（后台可管理）`);
    const modelCount = await modelRegistry.loadModels();

    // 启动时把模型情况打出来，部署后一眼就能看出配没配 key
    const defaultModel = modelRegistry.defaultModelId();
    const defCfg = defaultModel ? modelRegistry.resolveModel(defaultModel) : null;
    if (defCfg) {
      const keyNote = modelRegistry.modelApiKey(defCfg) ? '' : ' ⚠ 没有 key，用之前要先在后台填';
      console.log(`agent 默认模型：${defCfg.label}（${defCfg.model}）${keyNote}`);
      console.log(`agent 模型库：共 ${modelCount} 个，其中 ${modelRegistry.allModels().filter((m) => m.enabled).length} 个已启用`);
    } else {
      console.log(`agent 模型库：共 ${modelCount} 个，但没有设置默认模型`);
    }
    if (modelCount > 0 && !secretVault.canEncrypt()) {
      console.log('提示：没有配置 MODEL_SECRET，后台无法保存 API Key（只能读环境变量 LLM_API_KEY）');
    }

    const created = await userService.ensureAdminAccount();

    console.log(`\nMinePage 跑起来了 → http://${HOST}:${PORT}`);

    if (created) {
      console.log(`
┌──────────────────────────────────────────────┐
   已创建默认管理员账号（只在数据库为空时创建一次）

   用户名   ${created.username}
   密码     ${created.password}
   邮箱     ${created.email}

   ${created.generated ? '! 密码是随机生成的，只在这里显示一次，请立刻保存并改掉。' : '! 密码来自 ADMIN_PASSWORD 环境变量，请登录后改掉。'}
   登录地址 http://${HOST}:${PORT}/login
└──────────────────────────────────────────────┘`);
    }
  } catch (err) {
    console.error(`\n启动失败：数据库连不上或初始化出错（${MYSQL_HOST}:${MYSQL_PORT}/${MYSQL_DATABASE}）`);
    console.error(err?.message ?? err);
    process.exit(1);
  }
  }
}

const server = new MinePageServer();
server.start();

export default server;
