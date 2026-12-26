// 从 server.js 拆分出来的 DiscoverController。
import { FAVORITE_RANK_LIMIT } from '../config.js';
import { userService } from '../users.js';
import { SITE_TAGS } from '../sites.js';
import { socialService, FOLLOW_LIST_LIMIT } from '../social.js';

export class DiscoverController {
constructor({ response, auth }) {
  this.response = response;
  this.auth = auth;
}

/** tag key -> 中文标签。 */
tagLabelOf(key) {
  return SITE_TAGS.find((t) => t.key === key)?.label ?? '';
}

/** 粉丝数 / 关注数 / 我是否已关注。公开接口。 */
async handleUserSocial(req, res, [id]) {
  const target = await userService.findUserById(Number(id));
  if (!target) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个用户' });
    return;
  }

  const viewer = await this.auth.currentUser(req);
  const profile = await socialService.socialProfile(target.id);
  this.response.sendJson(res, 200, {
    ok: true,
    followers: profile.followers,
    following: profile.following,
    isFollowing: await socialService.isFollowing(viewer?.id ?? null, target.id),
  });
}

/** 某用户的粉丝 / 关注列表。?type=followers|following，默认 followers。公开接口。 */
async handleFollowList(req, res, [id]) {
  const target = await userService.findUserById(Number(id));
  if (!target) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个用户' });
    return;
  }

  const url = new URL(req.url, 'http://localhost');
  const type = url.searchParams.get('type') === 'following' ? 'following' : 'followers';
  const viewer = await this.auth.currentUser(req);
  const users = await socialService.listFollows(target.id, type, viewer?.id ?? null);
  this.response.sendJson(res, 200, { ok: true, type, users, limit: FOLLOW_LIST_LIMIT });
}

/** 社区发现流：公开上线站点 + 互动数字。?q= 模糊搜索，?tag= 标签筛选，?sort= 排序。 */
async handleDiscover(req, res) {
  const viewer = await this.auth.currentUser(req);
  const url = new URL(req.url, 'http://localhost');
  const q = String(url.searchParams.get('q') ?? '').slice(0, 50);
  const tagParam = String(url.searchParams.get('tag') ?? '');
  const tag = SITE_TAGS.some((t) => t.key === tagParam) ? tagParam : '';
  const sort = String(url.searchParams.get('sort') ?? '');

  const size = Math.min(50, Math.max(1, Number(url.searchParams.get('size')) || 10));
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);

  const { total, sites } = await socialService.discoverSites({ q, tag, sort, limit: size, offset: (page - 1) * size });

  this.response.sendJson(res, 200, {
    ok: true,
    total,
    page,
    size,
    pages: Math.max(1, Math.ceil(total / size)),
    sites: (await socialService.withViewerFlags(sites, viewer?.id)).map((s) => ({ ...s, tagLabel: this.tagLabelOf(s.tag) })),
  });
}

/** 收藏榜：公开接口，给首页侧栏用。 */
async handleFavoriteRank(req, res) {
  this.response.sendJson(res, 200, { ok: true, sites: await socialService.favoriteRank(FAVORITE_RANK_LIMIT) });
}

/** 创作者主页数据：资料 + 社交数字 + TA 的公开站点列表。 */
async handleCreatorProfile(req, res, [username]) {
  const page = await socialService.creatorPage(username);
  if (!page) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个创作者' });
    return;
  }

  const viewer = await this.auth.currentUser(req);
  this.response.sendJson(res, 200, {
    ok: true,
    user: page.user,
    stats: page.stats,
    isFollowing: await socialService.isFollowing(viewer?.id ?? null, page.user.id),
    isOwn: viewer?.id === page.user.id,
    sites: (await socialService.withViewerFlags(page.sites, viewer?.id)).map((s) => ({
      ...s,
      tagLabel: this.tagLabelOf(s.tag),
      // 卡片上的作者区、访问 / 编辑 / 删除按钮都要靠这个拼地址
      author: { id: page.user.id, name: page.user.username, username: page.user.username },
    })),
  });
}

/** 用户搜索（搜索下拉的「用户」分区用）。 */
async handleUserSearch(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const q = String(url.searchParams.get('q') ?? '').slice(0, 50);
  this.response.sendJson(res, 200, { ok: true, users: await socialService.searchUsers(q) });
}
}
