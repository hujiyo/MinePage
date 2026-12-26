// 从 server.js 拆分出来的 SocialController。
import { COMMENT_MAX, MAX_COINS_PER_SITE } from '../config.js';
import { userService } from '../users.js';
import { siteService } from '../sites.js';
import { socialService, FOLDER_NAME_MAX } from '../social.js';
import { coinService } from '../coins.js';

export class SocialController {
constructor({ response, body, auth, discover }) {
  this.response = response;
  this.body = body;
  this.auth = auth;
  this.discover = discover;
}

/** 按「作者用户名 + 站名」取站点头部，不存在时已回 404 并返回 null。 */
async siteHeaderOrRespond(res, username, name) {
  const site = await siteService.findSiteHeaderByUsername(username, name);
  if (!site) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个站点' });
    return null;
  }
  return site;
}

/** 已下线的站点不再接受新的互动（看统计和评论列表没关系）。 */
activeSiteOrRespond(res, site) {
  if (site.status !== 'active') {
    this.response.sendJson(res, 451, { ok: false, message: '站点已下线，暂停互动' });
    return null;
  }
  return site;
}

/** 互动数字汇总。公开接口，登录后附带「我是否赞过 / 藏过」。 */
async handleSiteStats(req, res, [username, name]) {
  const site = await this.siteHeaderOrRespond(res, username, name);
  if (!site) return;

  const viewer = await this.auth.currentUser(req);
  // 附带站点与作者信息，观看包装页一次请求全拿到
  const authorRow = await userService.findUserById(site.owner_id);
  this.response.sendJson(res, 200, {
    ok: true,
    stats: await socialService.siteStats(site.id, viewer?.id ?? null),
    site: {
      name: site.name,
      title: site.title || site.name,
      description: site.description,
      tag: site.tag,
      tagLabel: this.discover.tagLabelOf(site.tag),
      ownerId: site.owner_id,
      status: site.status,
      author: authorRow
        ? {
            id: authorRow.id,
            name: authorRow.username,
            username: authorRow.username,
          }
        : null,
    },
  });
}

async handleSiteLike(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.siteHeaderOrRespond(res, username, name);
  if (!site || !this.activeSiteOrRespond(res, site)) return;

  await socialService.likeSite(site.id, user.id);
  this.response.sendJson(res, 200, { ok: true, liked: true, likes: await socialService.countLikes(site.id) });
}

async handleSiteUnlike(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.siteHeaderOrRespond(res, username, name);
  if (!site) return;

  await socialService.unlikeSite(site.id, user.id);
  this.response.sendJson(res, 200, { ok: true, liked: false, likes: await socialService.countLikes(site.id) });
}

/** 投币：和点赞不同，这是不可撤回的一次性事件（没有对应的 DELETE 接口）。
 *  body `{count: 1|2}`，不传按 1 枚。 */
async handleSiteCoin(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.siteHeaderOrRespond(res, username, name);
  if (!site || !this.activeSiteOrRespond(res, site)) return;

  if (site.owner_id === user.id) {
    this.response.sendJson(res, 400, { ok: false, message: '不能给自己的页面投币' });
    return;
  }

  const body = await this.body.readBody(req, res);
  if (!body) return;

  // 只接受 1 或 2：数量来自前端的两个按钮，不让人传 0 或负数
  const count = body.count === undefined ? 1 : Number(body.count);
  if (!Number.isInteger(count) || count < 1 || count > MAX_COINS_PER_SITE) {
    this.response.sendJson(res, 400, { ok: false, message: `一次投 1 到 ${MAX_COINS_PER_SITE} 枚` });
    return;
  }

  try {
    const result = await coinService.chargeCoins({ siteId: site.id, siteOwnerId: site.owner_id, giverId: user.id, count });
    this.response.sendJson(res, 200, { ok: true, ...result });
  } catch (err) {
    if (err.code === 'COIN_LIMIT' || err.code === 'COIN_SHORT') {
      this.response.sendJson(res, err.code === 'COIN_SHORT' ? 402 : 409, { ok: false, message: err.message });
      return;
    }
    console.error('[site-coin]', err);
    this.response.sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

/** 我的硬币页数据：余额、配额、流水。 */
async handleCoinsSummary(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  this.response.sendJson(res, 200, {
    ok: true,
    balance: await coinService.coinBalance(user.id),
    quota: await coinService.siteQuota(user.id),
    received: await coinService.coinsReceived(user.id),
    ledger: (await coinService.listLedger(user.id)).map((row) => ({
      delta: Number(row.delta),
      reason: row.reason,
      at: row.created_at,
    })),
  });
}

/** 花硬币换一份额外站点配额。 */
async handleCoinQuotaRedeem(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  try {
    const result = await coinService.redeemQuotaSlot(user.id);
    this.response.sendJson(res, 200, { ok: true, ...result });
  } catch (err) {
    if (err.code === 'COIN_SHORT') {
      this.response.sendJson(res, 402, { ok: false, message: err.message });
      return;
    }
    console.error('[coin-quota]', err);
    this.response.sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

async handleSiteCommentsList(req, res, [username, name]) {
  const site = await this.siteHeaderOrRespond(res, username, name);
  if (!site) return;

  this.response.sendJson(res, 200, { ok: true, total: await socialService.countComments(site.id), comments: await socialService.listComments(site.id) });
}

async handleSiteCommentAdd(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.siteHeaderOrRespond(res, username, name);
  if (!site || !this.activeSiteOrRespond(res, site)) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const content = String(body.content ?? '').trim();
  if (content === '') {
    this.response.sendJson(res, 400, { ok: false, message: '评论不能是空的' });
    return;
  }
  if (content.length > COMMENT_MAX) {
    this.response.sendJson(res, 400, { ok: false, message: `评论最多 ${COMMENT_MAX} 字` });
    return;
  }

  // 一级回复：被回复的评论必须存在且属于同一站点
  let replyTo = null;
  if (body.replyTo !== undefined && body.replyTo !== null) {
    const parent = await socialService.getComment(Number(body.replyTo));
    if (!parent || parent.site_id !== site.id) {
      this.response.sendJson(res, 400, { ok: false, message: '要回复的评论不存在' });
      return;
    }
    replyTo = parent.id;
  }

  const id = await socialService.addComment({ siteId: site.id, userId: user.id, replyTo, content });
  this.response.sendJson(res, 201, {
    ok: true,
    comment: {
      id,
      replyTo,
      content,
      createdAt: new Date().toISOString(),
      author: { id: user.id, name: user.username, username: user.username },
    },
    total: await socialService.countComments(site.id),
  });
}

/** 删评论：作者本人或管理员。删掉的评论若有回复，回复一并级联删除。 */
async handleSiteCommentDelete(req, res, [username, name, id]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.siteHeaderOrRespond(res, username, name);
  if (!site) return;

  const comment = await socialService.getComment(Number(id));
  if (!comment || comment.site_id !== site.id) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这条评论' });
    return;
  }
  if (comment.user_id !== user.id && !user.isAdmin) {
    this.response.sendJson(res, 403, { ok: false, message: '只能删除自己的评论' });
    return;
  }

  await socialService.deleteComment(comment.id);
  this.response.sendJson(res, 200, { ok: true, total: await socialService.countComments(site.id) });
}

async handleSiteFavorite(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.siteHeaderOrRespond(res, username, name);
  if (!site || !this.activeSiteOrRespond(res, site)) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  // 收藏夹用简单版：只存一个名字，不传就是「默认收藏夹」
  const folder = String(body.folder ?? '').trim() || '默认收藏夹';
  if (folder.length > FOLDER_NAME_MAX) {
    this.response.sendJson(res, 400, { ok: false, message: `收藏夹名字最多 ${FOLDER_NAME_MAX} 字` });
    return;
  }

  await socialService.favoriteSite(site.id, user.id, folder);
  this.response.sendJson(res, 200, {
    ok: true,
    favorited: true,
    folder,
    favorites: await socialService.countFavorites(site.id),
  });
}

async handleSiteUnfavorite(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.siteHeaderOrRespond(res, username, name);
  if (!site) return;

  await socialService.unfavoriteSite(site.id, user.id);
  this.response.sendJson(res, 200, { ok: true, favorited: false, favorites: await socialService.countFavorites(site.id) });
}

/** 关注 / 取关一个用户（按用户 id）。不能关注自己。 */
async handleUserFollow(req, res, [id]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const targetId = Number(id);
  if (targetId === user.id) {
    this.response.sendJson(res, 400, { ok: false, message: '不能关注自己' });
    return;
  }
  if (!(await userService.findUserById(targetId))) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个用户' });
    return;
  }

  await socialService.followUser(user.id, targetId);
  this.response.sendJson(res, 200, { ok: true, following: true, followers: (await socialService.socialProfile(targetId)).followers });
}

async handleUserUnfollow(req, res, [id]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const targetId = Number(id);
  if ((await socialService.unfollowUser(user.id, targetId)) === 0 && !(await userService.findUserById(targetId))) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个用户' });
    return;
  }

  this.response.sendJson(res, 200, { ok: true, following: false, followers: (await socialService.socialProfile(targetId)).followers });
}
}
