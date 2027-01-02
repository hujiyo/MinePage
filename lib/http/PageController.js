// 从 server.js 拆分出来的 PageController。


export class PageController {
constructor({ response, auth, assets }) {
  this.response = response;
  this.auth = auth;
  this.assets = assets;
}

/** 社区首页（发现流）。 */
async handleRoot(req, res) {
  await this.assets.sendPage(res, 'discover.html');
}

/** 老投稿页：投稿已并入「创作」页的「投稿」标签，这里只做跳转。 */
async handleUploadPage(req, res) {
  this.response.sendRedirect(res, '/sites?tab=upload');
}

async handleLoginPage(req, res) {
  if (await this.auth.currentUser(req)) {
    this.response.sendRedirect(res, '/');
    return;
  }
  await this.assets.sendPage(res, 'login.html');
}

async handleAdminPage(req, res) {
  const user = await this.auth.currentUser(req);
  if (!user) {
    this.response.sendLoginRedirect(req, res);
    return;
  }
  if (!user.isAdmin) {
    this.response.sendHtml(res, 403, this.assets.messagePage('没有权限', '这个页面只有管理员能看。'));
    return;
  }
  await this.assets.sendPage(res, 'admin.html');
}

  /** MCP 接入页（密钥管理）：从创作页右上角入口进来，需要登录。 */
  async handleMcpTokensPage(req, res) {
    if (!(await this.auth.currentUser(req))) {
      this.response.sendLoginRedirect(req, res);
      return;
    }
    await this.assets.sendPage(res, 'mcp.html');
  }

async handleForgotPage(req, res) {
  if (await this.auth.currentUser(req)) {
    this.response.sendRedirect(res, '/');
    return;
  }
  await this.assets.sendPage(res, 'forgot.html');
}

async handleAccountPage(req, res) {
  if (!(await this.auth.currentUser(req))) {
    this.response.sendLoginRedirect(req, res);
    return;
  }
  await this.assets.sendPage(res, 'account.html');
}

/** 页面管理页：站点列表 / 访问 / 编辑 / 删除。 */
async handleSitesPage(req, res) {
  if (!(await this.auth.currentUser(req))) {
    this.response.sendLoginRedirect(req, res);
    return;
  }
  await this.assets.sendPage(res, 'sites.html');
}

/** 新建网页：空态对话栏（图 4），agent 开始编码后跳到工作区。 */
async handleStudioNewPage(req, res) {
  if (!(await this.auth.currentUser(req))) {
    this.response.sendLoginRedirect(req, res);
    return;
  }
  await this.assets.sendPage(res, 'studio-new.html');
}

/** 工作区（图 3）：左边对话栏，右边预览 / 代码。 */
async handleWorkspacePage(req, res) {
  if (!(await this.auth.currentUser(req))) {
    this.response.sendLoginRedirect(req, res);
    return;
  }
  await this.assets.sendPage(res, 'workspace.html');
}

/** 站点管理编辑页（单页编辑 / 多页文件管理，也是未来智能体辅助编辑的挂载点）。 */
async handleSiteEditPage(req, res) {
  if (!(await this.auth.currentUser(req))) {
    this.response.sendLoginRedirect(req, res);
    return;
  }
  await this.assets.sendPage(res, 'site.html');
}

/**
 * /qwq/:用户名 创作者公开主页。
 *
 * 没有另设 /u/:用户名：用户空间入口就是这一个地址，少一次跳转，
 * 也让「用户的所有东西都挂在 /qwq/<用户名> 下」这条规则没有例外。
 * 用户空间下恰好两段时是主页，三段时是站点（见 handleRequest 末尾）。
 */
async handleUserPage(req, res) {
  await this.assets.sendPage(res, 'user.html');
}

/** /view/:站名 观看包装页：平台导航条 + iframe 嵌用户站点 + 评论区。 */
async handleViewPage(req, res) {
  await this.assets.sendPage(res, 'view.html');
}

/** 通知列表页。 */
async handleNotificationsPage(req, res) {
  await this.assets.sendPage(res, 'notifications.html');
}

/** 我的收藏页。 */
async handleFavoritesPage(req, res) {
  if (!(await this.auth.currentUser(req))) {
    this.response.sendLoginRedirect(req, res);
    return;
  }
  await this.assets.sendPage(res, 'favorites.html');
}

/** 浏览历史页。 */
async handleHistoryPage(req, res) {
  if (!(await this.auth.currentUser(req))) {
    this.response.sendLoginRedirect(req, res);
    return;
  }
  await this.assets.sendPage(res, 'history.html');
}

/** 私信页。 */
async handleMessagesPage(req, res) {
  if (!(await this.auth.currentUser(req))) {
    this.response.sendLoginRedirect(req, res);
    return;
  }
  await this.assets.sendPage(res, 'messages.html');
}
}
