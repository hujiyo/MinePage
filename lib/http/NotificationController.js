// 从 server.js 拆分出来的 NotificationController。
import { COMMENT_MAX } from '../config.js';
import { userService } from '../users.js';
import { siteService } from '../sites.js';
import { socialService, FOLDER_NAME_MAX } from '../social.js';

export class NotificationController {
constructor({ response, body, auth, discover }) {
  this.response = response;
  this.body = body;
  this.auth = auth;
  this.discover = discover;
}

/** 收藏夹名字：去空白后必须 1..FOLDER_NAME_MAX 字，不合法返回 null。 */
normalizeFolderName(value) {
  const name = String(value ?? '').trim();
  if (!name || name.length > FOLDER_NAME_MAX) return null;
  return name;
}

/** 列表统一补 tagLabel。 */
withTagLabel(sites) {
  return sites.map((s) => ({ ...s, tagLabel: this.discover.tagLabelOf(s.tag) }));
}

/** 通知列表：谁赞 / 评 / 藏 / 关注了我。
 *  这个接口同时把已读游标推到本批最新一条，所以「打开通知页」就等于读过这批。 */
async handleNotificationsList(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  this.response.sendJson(res, 200, {
    ok: true,
    items: await socialService.listNotifications(user.id),
  });
}

/** 标记通知已读：把已读时间戳推进到当前时刻。 */
async handleNotificationsSeen(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  await socialService.markNotificationsSeen(user.id);
  this.response.sendJson(res, 200, { ok: true });
}

/** 我的浏览历史列表。 */
async handleHistoryList(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  this.response.sendJson(res, 200, { ok: true, sites: this.withTagLabel(await socialService.listHistory(user.id)) });
}

/** 记录浏览历史（观看页打开时调用）。body: { username, site } */
async handleHistoryRecord(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const site = await siteService.findSiteHeaderByUsername(String(body.username ?? ''), String(body.site ?? ''));
  if (!site) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个站点' });
    return;
  }

  await socialService.recordView(user.id, site.id);
  this.response.sendJson(res, 200, { ok: true });
}

/** 删除单条浏览历史（/api/history/:用户名/:站名）。 */
async handleHistoryDelete(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await siteService.findSiteHeaderByUsername(username, name);
  if (site) await socialService.removeHistory(user.id, site.id);
  this.response.sendJson(res, 200, { ok: true });
}

/** 清空浏览历史。 */
async handleHistoryClear(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  await socialService.clearHistory(user.id);
  this.response.sendJson(res, 200, { ok: true });
}

/** 我的收藏列表（平铺，前端按收藏夹分组）。 */
async handleFavoritesList(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  this.response.sendJson(res, 200, {
    ok: true,
    sites: this.withTagLabel(await socialService.withViewerFlags(await socialService.listFavorites(user.id), user.id)),
    folders: await socialService.listFavoriteFolders(user.id),
  });
}

/** 收藏夹清单（我的收藏页左侧分类、观看页收藏选择器共用）。 */
async handleFavoriteFolders(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  this.response.sendJson(res, 200, { ok: true, folders: await socialService.listFavoriteFolders(user.id) });
}

/** 新建收藏夹。 */
async handleFavoriteFolderCreate(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const name = this.normalizeFolderName(body.name);
  if (!name) {
    this.response.sendJson(res, 400, { ok: false, message: `收藏夹名字不能为空，最多 ${FOLDER_NAME_MAX} 字` });
    return;
  }
  if (await socialService.favoriteFolderExists(user.id, name)) {
    this.response.sendJson(res, 409, { ok: false, message: '已经有同名收藏夹了' });
    return;
  }

  await socialService.createFavoriteFolder(user.id, name);
  this.response.sendJson(res, 200, { ok: true, name, folders: await socialService.listFavoriteFolders(user.id) });
}

/** 重命名收藏夹：夹子名和夹内收藏一起改。 */
async handleFavoriteFolderRename(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const from = this.normalizeFolderName(body.from);
  const to = this.normalizeFolderName(body.to);
  if (!from || !to) {
    this.response.sendJson(res, 400, { ok: false, message: `收藏夹名字不能为空，最多 ${FOLDER_NAME_MAX} 字` });
    return;
  }
  if (from === to) {
    this.response.sendJson(res, 200, { ok: true, name: to, folders: await socialService.listFavoriteFolders(user.id) });
    return;
  }
  if (!(await socialService.favoriteFolderExists(user.id, from))) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个收藏夹' });
    return;
  }
  if (await socialService.favoriteFolderExists(user.id, to)) {
    this.response.sendJson(res, 409, { ok: false, message: '已经有同名收藏夹了' });
    return;
  }

  await socialService.renameFavoriteFolder(user.id, from, to);
  this.response.sendJson(res, 200, { ok: true, name: to, folders: await socialService.listFavoriteFolders(user.id) });
}

/** 删除收藏夹：只允许删空夹子，且至少保留一个。 */
async handleFavoriteFolderDelete(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const name = this.normalizeFolderName(body.name);
  if (!name) {
    this.response.sendJson(res, 400, { ok: false, message: '收藏夹名字不能为空' });
    return;
  }

  const folders = await socialService.listFavoriteFolders(user.id);
  const target = folders.find((f) => f.name === name);
  if (!target) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个收藏夹' });
    return;
  }
  if (target.count > 0) {
    this.response.sendJson(res, 400, { ok: false, message: '收藏夹里还有页面，先移走或取消收藏再删' });
    return;
  }
  if (folders.length <= 1) {
    this.response.sendJson(res, 400, { ok: false, message: '至少保留一个收藏夹' });
    return;
  }

  await socialService.deleteFavoriteFolder(user.id, name);
  this.response.sendJson(res, 200, { ok: true, folders: await socialService.listFavoriteFolders(user.id) });
}

/** 批量操作：把选中的收藏移到某个收藏夹（不存在就建），或批量取消收藏。 */
async handleFavoritesBatch(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const action = String(body.action ?? '');
  const names = Array.isArray(body.sites) ? body.sites.map((n) => String(n)).slice(0, 200) : [];
  if (!names.length) {
    this.response.sendJson(res, 400, { ok: false, message: '先选中要操作的页面' });
    return;
  }

  const siteIds = await socialService.favoriteSiteIds(user.id, names);
  if (!siteIds.length) {
    this.response.sendJson(res, 404, { ok: false, message: '选中的页面已经不在收藏里了' });
    return;
  }

  if (action === 'move') {
    const folder = this.normalizeFolderName(body.folder);
    if (!folder) {
      this.response.sendJson(res, 400, { ok: false, message: `收藏夹名字不能为空，最多 ${FOLDER_NAME_MAX} 字` });
      return;
    }
    if (!(await socialService.favoriteFolderExists(user.id, folder))) await socialService.createFavoriteFolder(user.id, folder);
    const moved = await socialService.moveFavorites(user.id, siteIds, folder);
    this.response.sendJson(res, 200, {
      ok: true,
      moved,
      folder,
      sites: this.withTagLabel(await socialService.listFavorites(user.id)),
      folders: await socialService.listFavoriteFolders(user.id),
    });
    return;
  }

  if (action === 'remove') {
    const removed = await socialService.removeFavorites(user.id, siteIds);
    this.response.sendJson(res, 200, {
      ok: true,
      removed,
      sites: this.withTagLabel(await socialService.listFavorites(user.id)),
      folders: await socialService.listFavoriteFolders(user.id),
    });
    return;
  }

  this.response.sendJson(res, 400, { ok: false, message: '不认识的批量操作' });
}

/** 私信会话列表。 */
async handleConversations(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  this.response.sendJson(res, 200, { ok: true, conversations: await socialService.listConversations(user.id) });
}

/** 与某人的消息往来，顺手把对方发来的标为已读。 */
async handleMessagesWith(req, res, [id]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const otherId = Number(id);
  if (otherId === user.id) {
    this.response.sendJson(res, 400, { ok: false, message: '不能和自己私信' });
    return;
  }
  const other = await userService.findUserById(otherId);
  if (!other) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个用户' });
    return;
  }

  const messages = await socialService.listMessagesWith(user.id, otherId);
  await socialService.markConversationRead(user.id, otherId);
  this.response.sendJson(res, 200, {
    ok: true,
    user: {
      id: other.id,
      name: other.username,
      username: other.username,
      bio: other.bio ?? '',
    },
    messages,
  });
}

/** 发私信。 */
async handleMessageSend(req, res, [id]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const otherId = Number(id);
  if (otherId === user.id) {
    this.response.sendJson(res, 400, { ok: false, message: '不能和自己私信' });
    return;
  }
  const other = await userService.findUserById(otherId);
  if (!other) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个用户' });
    return;
  }
  if (other.status !== 'active') {
    this.response.sendJson(res, 403, { ok: false, message: '对方账号当前不可用' });
    return;
  }

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const content = String(body.content ?? '').trim();
  if (content === '') {
    this.response.sendJson(res, 400, { ok: false, message: '私信不能是空的' });
    return;
  }
  if (content.length > COMMENT_MAX) {
    this.response.sendJson(res, 400, { ok: false, message: `私信最多 ${COMMENT_MAX} 字` });
    return;
  }

  const mid = await socialService.sendMessage(user.id, otherId, content);
  this.response.sendJson(res, 201, { ok: true, id: mid, at: new Date().toISOString() });
}
}
