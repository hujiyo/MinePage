import { db } from './db.js';
import { MAX_COINS_PER_SITE } from './config.js';
import { coinService } from './coins.js';

export const DEFAULT_FOLDER = '默认收藏夹';
export const FOLDER_NAME_MAX = 50;
export const FOLLOW_LIST_LIMIT = 200;

/** 互动数据层：点赞 / 评论 / 收藏 / 关注 / 浏览量。
 *  只做数据操作，鉴权与参数校验在 server.js 的接口层。 */
export class SocialService {
  // ---------------------------------------------------------------- 内部辅助
  #nowIso() {
    return new Date().toISOString();
  }

  static #DISCOVER_SORTS = {
    '': 's.updated_at DESC, s.id DESC',
    views: 's.views DESC, s.updated_at DESC, s.id DESC',
    likes: 'likes DESC, s.updated_at DESC, s.id DESC',
    // 收藏数大量并列，光靠 updated_at 排会让名次随改简介抖动，
    // 所以看完收藏看浏览、最后兜到 id，保证同一时刻的榜是确定的。
    favorites: 'favorites DESC, s.views DESC, s.updated_at DESC, s.id DESC',
    comments: 'comments DESC, s.updated_at DESC, s.id DESC',
    newest: 's.created_at DESC, s.id DESC',
  };

  static #SITE_CARD_FIELDS = `
  s.name, s.title, s.description, s.tag, s.views, s.updated_at,
  (SELECT COUNT(*) FROM likes l WHERE l.site_id = s.id)     AS likes,
  (SELECT COUNT(*) FROM comments c WHERE c.site_id = s.id)  AS comments,
  (SELECT COUNT(*) FROM favorites f WHERE f.site_id = s.id) AS favorites,
  EXISTS(SELECT 1 FROM site_covers cv WHERE cv.site_id = s.id) AS has_cover`;

  static #toSiteCard(r) {
    return ({
      name: r.name,
      title: r.title,
      description: r.description,
      tag: r.tag,
      views: r.views,
      likes: r.likes,
      comments: r.comments,
      favorites: r.favorites,
      hasCover: Boolean(r.has_cover),
      updatedAt: r.updated_at,
    });
  }

  static #notificationsSql(forCount) {
    return `
  SELECT 'like' AS type, l.created_at AS at,
         u.id AS actor_id, u.username AS actor_username,
         u.username AS actor,
         s.name AS site_name, s.title AS site_title,
         (SELECT o.username FROM users o WHERE o.id = s.owner_id) AS site_owner,
         NULL AS snippet
    FROM likes l
    JOIN sites s ON s.id = l.site_id
    JOIN users u ON u.id = l.user_id
   WHERE s.owner_id = ? AND l.user_id != ?
  UNION ALL
  SELECT 'comment', c.created_at,
         u.id, u.username,
         u.username,
         s.name, s.title,
         (SELECT o.username FROM users o WHERE o.id = s.owner_id),
         c.content
    FROM comments c
    JOIN sites s ON s.id = c.site_id
    JOIN users u ON u.id = c.user_id
   WHERE s.owner_id = ? AND c.user_id != ?
  UNION ALL
  SELECT 'favorite', f.created_at,
         u.id, u.username,
         u.username,
         s.name, s.title,
         (SELECT o.username FROM users o WHERE o.id = s.owner_id),
         NULL
    FROM favorites f
    JOIN sites s ON s.id = f.site_id
    JOIN users u ON u.id = f.user_id
   WHERE s.owner_id = ? AND f.user_id != ?
  UNION ALL
  SELECT 'coin', cl.created_at,
         u.id, u.username,
         u.username,
         s.name, s.title,
         (SELECT o.username FROM users o WHERE o.id = s.owner_id),
         -- 投币枚数放进 snippet 槽位。UNION 各分支的列必须同排序规则，
         -- CAST 出来的字符串是 utf8mb3，和 comments.content(utf8mb4) 混用会报
         -- ER_CANT_AGGREGATE_NCOLLATIONS，所以显式指定 utf8mb4。
         CONVERT(CAST(cl.delta AS CHAR) USING utf8mb4)
    FROM coin_ledger cl
    JOIN sites s ON s.id = cl.site_id
    JOIN users u ON u.id = cl.from_user_id
   WHERE cl.user_id = ? AND cl.reason = 'received' AND cl.from_user_id != ?
  UNION ALL
  SELECT 'follow', fo.created_at,
         u.id, u.username,
         u.username,
         NULL, NULL, NULL, NULL
    FROM follows fo
    JOIN users u ON u.id = fo.follower_id
   WHERE fo.followee_id = ?${forCount ? '' : '\n   ORDER BY at DESC\n   LIMIT 50'}`;
  }

  static #notificationArgs(userId) {
    return Array(9).fill(userId);
  }

  static #siteCardAuthorFields() {
    return `
  ${SocialService.#SITE_CARD_FIELDS},
  u.id AS author_id,
  u.username AS author_name,
  u.username AS author_username`;
  }

  static #toCardWithAuthor(r) {
    return ({
      ...SocialService.#toSiteCard(r),
      author: { id: r.author_id, name: r.author_name, username: r.author_username ?? null },
    });
  }

  // ---------------------------------------------------------------- 对外行为

  // ---------------------------------------------------------------- 浏览量

  async incrementViews(siteId) {
    await db.run('UPDATE sites SET views = views + 1 WHERE id = ?', siteId);
  }

  // ---------------------------------------------------------------- 点赞

  async likeSite(siteId, userId) {
    await db.run('INSERT IGNORE INTO likes (site_id, user_id, created_at) VALUES (?, ?, ?)', siteId, userId, this.#nowIso());
  }

  async unlikeSite(siteId, userId) {
    return (await db.run('DELETE FROM likes WHERE site_id = ? AND user_id = ?', siteId, userId)).changes;
  }

  async hasLiked(siteId, userId) {
    if (!userId) return false;
    return Boolean(await db.get('SELECT 1 FROM likes WHERE site_id = ? AND user_id = ?', siteId, userId));
  }

  async countLikes(siteId) {
    return (await db.get('SELECT COUNT(*) AS c FROM likes WHERE site_id = ?', siteId)).c;
  }

  // ---------------------------------------------------------------- 评论

  /** 发评论。replyTo 由调用方校验过「存在且属于同一站点」后才传进来。 */
  async addComment({ siteId, userId, replyTo = null, content }) {
    const result = await db.run(
      'INSERT INTO comments (site_id, user_id, reply_to, content, created_at) VALUES (?, ?, ?, ?, ?)',
      siteId,
      userId,
      replyTo,
      content,
      this.#nowIso(),
    );
    return Number(result.lastInsertRowid);
  }

  async getComment(id) {
    return (
      (await db.get('SELECT id, site_id, user_id, reply_to, content, created_at FROM comments WHERE id = ?', id)) ?? null
    );
  }

  async countComments(siteId) {
    return (await db.get('SELECT COUNT(*) AS c FROM comments WHERE site_id = ?', siteId)).c;
  }

  /** 评论列表（老→新），带作者用户名。 */
  async listComments(siteId) {
    const rows = await db.all(
      `SELECT c.id, c.reply_to, c.content, c.created_at,
              c.user_id AS author_id, u.username AS author_username
       FROM comments c
       LEFT JOIN users u ON u.id = c.user_id
       WHERE c.site_id = ?
       ORDER BY c.created_at ASC, c.id ASC`,
      siteId,
    );

    return rows.map((r) => ({
      id: r.id,
      replyTo: r.reply_to,
      content: r.content,
      createdAt: r.created_at,
      author: {
        id: r.author_id,
        name: r.author_username ?? '',
        username: r.author_username ?? null,
      },
    }));
  }

  async deleteComment(id) {
    return (await db.run('DELETE FROM comments WHERE id = ?', id)).changes;
  }

  // ---------------------------------------------------------------- 收藏


  /** 收藏一个站点。folder 为空就落到默认收藏夹，并顺手把收藏夹名登记进 favorite_folders。 */
  async favoriteSite(siteId, userId, folder) {
    const name = String(folder ?? '').trim() || DEFAULT_FOLDER;
    await db.run('INSERT IGNORE INTO favorite_folders (user_id, name, created_at) VALUES (?, ?, ?)', userId, name, this.#nowIso());
    await db.run(
      `INSERT INTO favorites (site_id, user_id, folder, created_at) VALUES (?, ?, ?, ?)
       AS new ON DUPLICATE KEY UPDATE folder = new.folder`,
      siteId,
      userId,
      name,
      this.#nowIso(),
    );
  }

  async unfavoriteSite(siteId, userId) {
    return (await db.run('DELETE FROM favorites WHERE site_id = ? AND user_id = ?', siteId, userId)).changes;
  }

  async hasFavorited(siteId, userId) {
    if (!userId) return false;
    return Boolean(await db.get('SELECT 1 FROM favorites WHERE site_id = ? AND user_id = ?', siteId, userId));
  }

  async countFavorites(siteId) {
    return (await db.get('SELECT COUNT(*) AS c FROM favorites WHERE site_id = ?', siteId)).c;
  }

  /** 这个站点被某人收进了哪个收藏夹（没收藏返回 null）。观看页收藏按钮要用它回显。 */
  async favoriteFolderOf(siteId, userId) {
    if (!userId) return null;
    const row = await db.get('SELECT folder FROM favorites WHERE site_id = ? AND user_id = ?', siteId, userId);
    return row ? (row.folder || DEFAULT_FOLDER) : null;
  }

  // ---------------------------------------------------------------- 收藏夹

  /**
   * 我的收藏夹清单：favorite_folders 里的（含空夹子）+ 收藏记录里出现过的名字，
   * 带上各自收藏数。一个夹子都没有时给一个「默认收藏夹」兜底，保证前端永远有地方可选。
   */
  async listFavoriteFolders(userId) {
    const defined = await db.all(
      'SELECT name, created_at FROM favorite_folders WHERE user_id = ?',
      userId,
    );
    const used = await db.all(
      `SELECT f.folder AS name, COUNT(*) AS c, MAX(f.created_at) AS latest
       FROM favorites f
       JOIN sites s ON s.id = f.site_id
      WHERE f.user_id = ? AND s.status = 'active'
      GROUP BY f.folder`,
      userId,
    );

    const map = new Map();
    defined.forEach((r) => map.set(r.name, { name: r.name, count: 0, latest: r.created_at }));
    used.forEach((r) => {
      const name = r.name || DEFAULT_FOLDER;
      const item = map.get(name) ?? { name, count: 0, latest: '' };
      item.count += Number(r.c);
      item.latest = r.latest || item.latest;
      map.set(name, item);
    });
    if (map.size === 0) {
      // 第一次用收藏夹：把「默认收藏夹」落库，之后再建新夹也不会把它挤掉
      await this.createFavoriteFolder(userId, DEFAULT_FOLDER);
      map.set(DEFAULT_FOLDER, { name: DEFAULT_FOLDER, count: 0, latest: this.#nowIso() });
    }

    return Array.from(map.values())
      .sort((a, b) => String(b.latest).localeCompare(String(a.latest)))
      .map(({ name, count }) => ({ name, count }));
  }

  /** 收藏夹是否存在（表里有记录，或有收藏落在这个名字上）。 */
  async favoriteFolderExists(userId, name) {
    const row = await db.get(
      `SELECT 1 AS x FROM favorite_folders WHERE user_id = ? AND name = ?
     UNION ALL
     SELECT 1 FROM favorites WHERE user_id = ? AND folder = ? LIMIT 1`,
      userId,
      name,
      userId,
      name,
    );
    return Boolean(row);
  }

  async createFavoriteFolder(userId, name) {
    await db.run('INSERT IGNORE INTO favorite_folders (user_id, name, created_at) VALUES (?, ?, ?)', userId, name, this.#nowIso());
  }

  /** 改名：收藏记录与收藏夹表一起改；表里原本没有这一行就地补一条。 */
  async renameFavoriteFolder(userId, from, to) {
    await db.run('UPDATE favorites SET folder = ? WHERE user_id = ? AND folder = ?', to, userId, from);
    const changed = (
      await db.run('UPDATE favorite_folders SET name = ? WHERE user_id = ? AND name = ?', to, userId, from)
    ).changes;
    if (!changed) await this.createFavoriteFolder(userId, to);
  }

  async deleteFavoriteFolder(userId, name) {
    return (await db.run('DELETE FROM favorite_folders WHERE user_id = ? AND name = ?', userId, name)).changes;
  }

  /** 批量把站点的收藏移到某个收藏夹（只动属于这个用户的记录）。 */
  async moveFavorites(userId, siteIds, folder) {
    if (!siteIds.length) return 0;
    const holes = siteIds.map(() => '?').join(',');
    return (
      await db.run(
        `UPDATE favorites SET folder = ? WHERE user_id = ? AND site_id IN (${holes})`,
        folder,
        userId,
        ...siteIds,
      )
    ).changes;
  }

  /** 批量取消收藏。 */
  async removeFavorites(userId, siteIds) {
    if (!siteIds.length) return 0;
    const holes = siteIds.map(() => '?').join(',');
    return (await db.run(`DELETE FROM favorites WHERE user_id = ? AND site_id IN (${holes})`, userId, ...siteIds)).changes;
  }

  /** 按站名取「我收藏过的」站点 id：批量移动 / 移除前先用它过滤一遍站名。 */
  async favoriteSiteIds(userId, names) {
    if (!names.length) return [];
    const holes = names.map(() => '?').join(',');
    const rows = await db.all(
      `SELECT s.id FROM sites s
       JOIN favorites f ON f.site_id = s.id AND f.user_id = ?
      WHERE s.name IN (${holes})`,
      userId,
      ...names,
    );
    return rows.map((r) => Number(r.id));
  }

  // ---------------------------------------------------------------- 关注

  async followUser(followerId, followeeId) {
    await db.run(
      'INSERT IGNORE INTO follows (follower_id, followee_id, created_at) VALUES (?, ?, ?)',
      followerId,
      followeeId,
      this.#nowIso(),
    );
  }

  async unfollowUser(followerId, followeeId) {
    return (await db.run('DELETE FROM follows WHERE follower_id = ? AND followee_id = ?', followerId, followeeId)).changes;
  }

  async isFollowing(followerId, followeeId) {
    if (!followerId) return false;
    return Boolean(await db.get('SELECT 1 FROM follows WHERE follower_id = ? AND followee_id = ?', followerId, followeeId));
  }

  /** 名单一次最多返回的人数（前端的「只显示最近 N 位」提示读同一个值）。 */

  /** 粉丝/关注列表。type='followers' 取粉丝（followee_id=userId），'following' 取其关注的人。
   *  viewerId 用于标记列表中每个人是否被 viewer 关注（前端「+关注/已关注」按钮用）。 */
  async listFollows(userId, type = 'followers', viewerId = null, limit = FOLLOW_LIST_LIMIT) {
    const otherCol = type === 'following' ? 'followee_id' : 'follower_id';
    const selfCol = type === 'following' ? 'follower_id' : 'followee_id';
    return db.all(
      `SELECT u.id,
              u.username AS name,
              u.username,
              u.bio,
              (SELECT COUNT(*) FROM follows f2 WHERE f2.followee_id = u.id) AS followers,
              EXISTS(
                SELECT 1 FROM follows f3
                WHERE f3.follower_id = ? AND f3.followee_id = u.id
              ) AS isFollowing
         FROM follows f
         JOIN users u ON u.id = f.${otherCol}
        WHERE f.${selfCol} = ? AND u.status = 'active'
        ORDER BY f.created_at DESC, u.id DESC
        LIMIT ?`,
      viewerId ?? 0,
      userId,
      limit,
    );
  }

  /** 粉丝数 + 关注数。 */
  async socialProfile(userId) {
    return (
      (await db.get(
        `SELECT
           (SELECT COUNT(*) FROM follows WHERE followee_id = ?) AS followers,
           (SELECT COUNT(*) FROM follows WHERE follower_id = ?) AS following`,
        userId,
        userId,
      )) ?? { followers: 0, following: 0 }
    );
  }

  // ---------------------------------------------------------------- 汇总

  /** 一个站点的互动数字。viewerId 传当前登录用户 id（可空），附带「我是否赞过 / 藏过 / 投过几枚」。 */
  async siteStats(siteId, viewerId = null) {
    const row = await db.get(
      `SELECT
         (SELECT views FROM sites WHERE id = ?)               AS views,
         (SELECT COUNT(*) FROM likes WHERE site_id = ?)       AS likes,
         (SELECT COUNT(*) FROM comments WHERE site_id = ?)    AS comments,
         (SELECT COUNT(*) FROM favorites WHERE site_id = ?)   AS favorites,
         (SELECT COALESCE(SUM(count), 0) FROM coin_charges WHERE site_id = ?) AS coins`,
      siteId,
      siteId,
      siteId,
      siteId,
      siteId,
    );

    return {
      views: row?.views ?? 0,
      likes: row?.likes ?? 0,
      comments: row?.comments ?? 0,
      favorites: row?.favorites ?? 0,
      coins: Number(row?.coins ?? 0),
      liked: await this.hasLiked(siteId, viewerId),
      favorited: await this.hasFavorited(siteId, viewerId),
      folder: await this.favoriteFolderOf(siteId, viewerId),
      coined: viewerId
        ? Number((await db.get('SELECT count FROM coin_charges WHERE site_id = ? AND user_id = ?', siteId, viewerId))?.count ?? 0)
        : 0,
      // 前端弹层要显示「最多还能投几枚」，上限跟着数据一起给，不在前端写死
      coinLimit: MAX_COINS_PER_SITE,
    };
  }

  /** 为一页站点卡片批量读取当前用户的赞和收藏状态，避免逐卡请求。 */
  async withViewerFlags(sites, viewerId) {
    if (!viewerId || sites.length === 0) {
      return sites.map((site) => ({ ...site, liked: false, favorited: false }));
    }
    const names = [...new Set(sites.map((site) => site.name))];
    const placeholders = names.map(() => '?').join(', ');
    const [likedRows, favoritedRows] = await Promise.all([
      db.all(`SELECT s.name FROM likes l JOIN sites s ON s.id = l.site_id
         WHERE l.user_id = ? AND s.name IN (${placeholders})`, viewerId, ...names),
      db.all(`SELECT s.name FROM favorites f JOIN sites s ON s.id = f.site_id
         WHERE f.user_id = ? AND s.name IN (${placeholders})`, viewerId, ...names),
    ]);
    const liked = new Set(likedRows.map((row) => row.name));
    const favorited = new Set(favoritedRows.map((row) => row.name));
    return sites.map((site) => ({ ...site, liked: liked.has(site.name), favorited: favorited.has(site.name) }));
  }

  // ---------------------------------------------------------------- 发现流（阶段 2）

  /** 社区发现流：已上线站点，默认按更新时间倒序。
   *  q 模糊匹配标题 / 简介 / 站名（LIKE 简单版，不做分词）；
   *  tag 精确匹配内容标签；sort 白名单排序（搜索结果页的排序条用）。
   *  作者展示名：用户名，没设置就用邮箱前缀。 */

  async discoverSites({ q = '', tag = '', sort = '', limit = 10, offset = 0 } = {}) {
    const where = ["s.status = 'active'"];
    const params = [];

    const kw = String(q).trim();
    if (kw) {
      // LIKE 通配符转义，防止 % / _ 干扰匹配
      const pattern = `%${kw.replace(/[\\%_]/g, '\\$&')}%`;
      where.push(
        // MySQL 会转义字符串里的反斜杠，这里要写四个才能落到 SQL 里一个
        "(s.title LIKE ? ESCAPE '\\\\' OR s.description LIKE ? ESCAPE '\\\\' OR s.name LIKE ? ESCAPE '\\\\')",
      );
      params.push(pattern, pattern, pattern);
    }
    if (tag) {
      where.push('s.tag = ?');
      params.push(tag);
    }

    // 白名单取排序，杜绝拼接注入
    const orderBy = SocialService.#DISCOVER_SORTS[String(sort)] ?? SocialService.#DISCOVER_SORTS[''];

    // 总数用同一套 where（条件只引 s.*，不必 JOIN users），供前端翻页
    const countRows = await db.all(
      `SELECT COUNT(*) AS c FROM sites s WHERE ${where.join(' AND ')}`,
      ...params,
    );
    const total = Number(countRows[0]?.c ?? 0);

    const rows = await db.all(
      `SELECT s.name, s.title, s.description, s.tag, s.views, s.updated_at,
              u.id AS author_id,
              u.username AS author_name,
              u.username AS author_username,
              (SELECT COUNT(*) FROM likes l WHERE l.site_id = s.id)      AS likes,
              (SELECT COUNT(*) FROM comments c WHERE c.site_id = s.id)   AS comments,
              (SELECT COUNT(*) FROM favorites f WHERE f.site_id = s.id)  AS favorites,
              (SELECT COUNT(*) FROM site_files sf WHERE sf.site_id = s.id) AS file_count,
              EXISTS(SELECT 1 FROM site_covers cv WHERE cv.site_id = s.id) AS has_cover
       FROM sites s
       LEFT JOIN users u ON u.id = s.owner_id
       WHERE ${where.join(' AND ')}
       ORDER BY ${orderBy}
       LIMIT ? OFFSET ?`,
      ...params,
      limit,
      offset,
    );

    const sites = rows.map((r) => {
      const fileCount = Number(r.file_count ?? 0);
      return {
        name: r.name,
        title: r.title,
        description: r.description,
        tag: r.tag,
        views: r.views,
        likes: r.likes,
        comments: r.comments,
        favorites: r.favorites,
        fileCount,
        kind: fileCount > 0 ? 'multi' : 'single',
        hasCover: Boolean(r.has_cover),
        updatedAt: r.updated_at,
        author: { id: r.author_id, name: r.author_name, username: r.author_username ?? null },
      };
    });

    return { total, sites };
  }

  /**
   * 收藏榜：被收藏过的已上线站点，按收藏数排。
   *
   * 门槛是「至少 1 个收藏」而不是「前 N 个」—— 收藏是登录用户才会产生的行为，
   * 项目早期凑不满一屏，把 0 收藏的新站填进去就是一份编出来的榜。
   * 不够就少给几条，前端按实际条数渲染；一条都没有时整段隐藏。
   *
   * 不设缓存也不落快照：整站只有几百行、favorites.site_id 有外键索引，
   * 每次首页加载算一遍的成本可以忽略。这样站点下线 / 被封禁会立刻从榜上消失，
   * 不会像快照那样挂到第二天零点。
   */
  async favoriteRank(limit = 10) {
    const rows = await db.all(
      `SELECT r.* FROM (
       SELECT s.id, s.name, s.title, s.views, s.updated_at,
              u.username AS author_username,
              (SELECT COUNT(*) FROM favorites f WHERE f.site_id = s.id) AS favorites
         FROM sites s
         LEFT JOIN users u ON u.id = s.owner_id
        WHERE s.status = 'active'
     ) AS r
      WHERE r.favorites > 0
      ORDER BY r.favorites DESC, r.views DESC, r.updated_at DESC, r.id DESC
      LIMIT ?`,
      limit,
    );

    return rows.map((r) => ({
      name: r.name,
      title: r.title,
      views: r.views,
      favorites: Number(r.favorites),
      updatedAt: r.updated_at,
      author: { username: r.author_username ?? null },
    }));
  }

  // ---------------------------------------------------------------- 创作者主页（阶段 3）


  /** 创作者公开主页：按用户名查 active 用户，附带社交数字与 TA 的公开站点列表。 */
  async creatorPage(username) {
    const user = await db.get(
      `SELECT id, username, bio, created_at FROM users
       WHERE username = ? AND status = 'active'`,
      String(username ?? ''),
    );
    if (!user) return null;

    const stats = await db.get(
      `SELECT
         (SELECT COUNT(*) FROM sites WHERE owner_id = ? AND status = 'active') AS sites,
         (SELECT COALESCE(SUM(views), 0) FROM sites WHERE owner_id = ? AND status = 'active') AS views`,
      user.id,
      user.id,
    );
    const social = await this.socialProfile(user.id);

    const sites = (
      await db.all(
        `SELECT ${SocialService.#SITE_CARD_FIELDS},
              (SELECT COUNT(*) FROM site_files sf WHERE sf.site_id = s.id) AS file_count
       FROM sites s
       WHERE s.owner_id = ? AND s.status = 'active'
       ORDER BY s.updated_at DESC, s.id DESC
       LIMIT 100`,
        user.id,
      )
    ).map((row) => {
      const fileCount = Number(row.file_count ?? 0);
      // 卡片地址（viewUrl / siteUrl / /cover）都依赖 site.author.username，
      // 这条链路不 JOIN users，作者信息直接用上面查到的 user 补上。
      return {
        ...SocialService.#toSiteCard(row),
        fileCount,
        kind: fileCount > 0 ? 'multi' : 'single',
        author: { id: user.id, name: user.username, username: user.username },
      };
    });

    return {
      user: {
        id: user.id,
        username: user.username,
        bio: user.bio ?? '',
        createdAt: user.created_at,
      },
      stats: {
        sites: stats.sites,
        views: stats.views,
        followers: social.followers,
        following: social.following,
        // 收到的硬币总量：作者花掉自己的币不会让这个数字变小
        coinsReceived: await coinService.coinsReceived(user.id),
      },
      sites,
    };
  }

  // ---------------------------------------------------------------- 通知（阶段 4）

  // 收到的互动事件 UNION：赞 / 评论 / 收藏 / 投币（落在我的站点上）+ 关注（指向我）。
  // 自己给自己的互动不算。动态查询，不建事件表（简单方案）。
  // 投币用流水而不是 coin_charges：后者一人一站只留一行，第二次投币会覆盖掉通知。

  /** 通知列表：最近的 50 条互动事件，新到旧。
   *  读取即已读：先用旧游标算出本批的 unread，再把游标推到本批最新一条的时间。
   *  本次返回的这批仍带未读高亮，下次进来才变灰（B 站 last_view_at 也是这个口径）。
   *  推进目标取「本批最新一条」而不是当前时刻：查询之后、回包之前产生的事件必须
   *  保持未读，用 now 会把它们静默吞掉。 */
  async listNotifications(userId) {
    const seenAt = (await db.get('SELECT notify_seen_at AS t FROM users WHERE id = ?', userId))?.t ?? '';
    const rows = await db.all(SocialService.#notificationsSql(false), ...SocialService.#notificationArgs(userId));
    const items = rows.map((r) => ({
      type: r.type,
      actor: r.actor,
      actorUsername: r.actor_username ?? null,
      siteOwner: r.site_owner ?? null,
      siteName: r.site_name ?? null,
      siteTitle: r.site_title ?? null,
      snippet: r.snippet ?? null,
      at: r.at,
      unread: r.at > seenAt,
    }));

    // ORDER BY at DESC LIMIT 50，rows[0] 就是本批最新的一条。
    // 带上 notify_seen_at < ? 的守卫：另一个标签页已经点到更新的位置时不要把游标拨回去。
    const newest = rows[0]?.at;
    if (newest) {
      await db.run(
        'UPDATE users SET notify_seen_at = ? WHERE id = ? AND notify_seen_at < ?',
        newest, userId, newest,
      );
    }

    return items;
  }

  /** 未读数：上次查看通知之后的新事件数（上限 99，防止无限增长）。 */
  async countUnread(userId) {
    const seenAt = (await db.get('SELECT notify_seen_at AS t FROM users WHERE id = ?', userId))?.t ?? '';

    const row = await db.get(
      `SELECT COUNT(*) AS n FROM (${SocialService.#notificationsSql(true)}) AS unread
       WHERE at > ?`,
      ...SocialService.#notificationArgs(userId),
      seenAt || '1970-01-01T00:00:00.000Z',
    );
    return Math.min(row?.n ?? 0, 99);
  }

  /** 进入通知页后调用：把已读时间戳推进到当前时刻。 */
  async markNotificationsSeen(userId) {
    await db.run('UPDATE users SET notify_seen_at = ? WHERE id = ?', new Date().toISOString(), userId);
  }

  // ---------------------------------------------------------------- 浏览历史 / 收藏夹列表 / 用户搜索 / 私信

  // 站点卡片 + 作者信息（历史 / 收藏列表的卡片要显示作者行）

  /** 记录浏览历史：一人一站一条，重复浏览刷新时间。 */
  async recordView(userId, siteId) {
    await db.run(
      `INSERT INTO view_history (user_id, site_id, viewed_at) VALUES (?, ?, ?)
       AS new ON DUPLICATE KEY UPDATE viewed_at = new.viewed_at`,
      userId,
      siteId,
      this.#nowIso(),
    );
  }

  async removeHistory(userId, siteId) {
    return (await db.run('DELETE FROM view_history WHERE user_id = ? AND site_id = ?', userId, siteId)).changes;
  }

  async clearHistory(userId) {
    return (await db.run('DELETE FROM view_history WHERE user_id = ?', userId)).changes;
  }

  /** 我的浏览历史：卡片形状同 discover 流，外加 viewedAt。 */
  async listHistory(userId, limit = 100) {
    const rows = await db.all(
      `SELECT ${SocialService.#siteCardAuthorFields()}, h.viewed_at AS viewed_at
       FROM view_history h
       JOIN sites s ON s.id = h.site_id
       LEFT JOIN users u ON u.id = s.owner_id
       WHERE h.user_id = ? AND s.status = 'active'
       ORDER BY h.viewed_at DESC
       LIMIT ?`,
      userId,
      limit,
    );
    return rows.map((r) => ({ ...SocialService.#toCardWithAuthor(r), viewedAt: r.viewed_at }));
  }

  /** 我的收藏：平铺返回（带收藏夹名与收藏时间），前端按 folder 分组渲染。 */
  async listFavorites(userId, limit = 100) {
    const rows = await db.all(
      `SELECT ${SocialService.#siteCardAuthorFields()}, f.folder AS folder, f.created_at AS favorited_at
       FROM favorites f
       JOIN sites s ON s.id = f.site_id
       LEFT JOIN users u ON u.id = s.owner_id
       WHERE f.user_id = ? AND s.status = 'active'
       ORDER BY f.created_at DESC
       LIMIT ?`,
      userId,
      limit,
    );
    return rows.map((r) => ({ ...SocialService.#toCardWithAuthor(r), folder: r.folder, favoritedAt: r.favorited_at }));
  }

  /** 用户搜索：按用户名 / 简介模糊匹配，粉丝多的排前面。 */
  async searchUsers(q, limit = 20) {
    const kw = String(q).trim();
    if (!kw) return [];

    const pattern = `%${kw.replace(/[\\%_]/g, '\\$&')}%`;
    const rows = await db.all(
      `SELECT u.id,
              u.username AS name,
              u.username, u.bio,
              (SELECT COUNT(*) FROM sites s WHERE s.owner_id = u.id AND s.status = 'active') AS site_count,
              (SELECT COUNT(*) FROM follows f WHERE f.followee_id = u.id) AS followers
       FROM users u
        WHERE u.status = 'active'
          AND (u.username LIKE ? ESCAPE '\\\\' OR u.bio LIKE ? ESCAPE '\\\\')
        ORDER BY followers DESC, u.id ASC
        LIMIT ?`,
      pattern,
      pattern,
      limit,
    );

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      username: r.username ?? null,
      bio: r.bio ?? '',
      sites: r.site_count,
      followers: r.followers,
    }));
  }

  // ---------------------------------------------------------------- 私信

  async sendMessage(senderId, receiverId, content) {
    const result = await db.run(
      'INSERT INTO messages (sender_id, receiver_id, content, created_at) VALUES (?, ?, ?, ?)',
      senderId,
      receiverId,
      content,
      this.#nowIso(),
    );
    return Number(result.lastInsertRowid);
  }

  /** 会话列表：每个聊过的人一条，带最后一句与未读数。 */
  async listConversations(userId) {
    const rows = await db.all(
      `SELECT u.id, u.username, u.email, u.bio,
              m.content AS last_content, m.created_at AS last_at, m.sender_id AS last_sender,
              (SELECT COUNT(*) FROM messages x
                WHERE x.sender_id = u.id AND x.receiver_id = ? AND x.read_at IS NULL) AS unread
       FROM (
         SELECT CASE WHEN sender_id = ? THEN receiver_id ELSE sender_id END AS partner_id,
                MAX(id) AS max_id
         FROM messages
         WHERE sender_id = ? OR receiver_id = ?
         GROUP BY partner_id
       ) t
       JOIN messages m ON m.id = t.max_id
       JOIN users u ON u.id = t.partner_id
       ORDER BY m.created_at DESC`,
      userId,
      userId,
      userId,
      userId,
    );

    return rows.map((r) => ({
      user: {
        id: r.id,
        name: r.username ?? String(r.email ?? '').split('@')[0],
        username: r.username ?? null,
        bio: r.bio ?? '',
      },
      lastMessage: { content: r.last_content, at: r.last_at, fromMe: r.last_sender === userId },
      unread: r.unread,
    }));
  }

  /** 与某人的消息往来（新→旧取回后反转成旧→新）。 */
  async listMessagesWith(userId, otherId, limit = 200) {
    const rows = await db.all(
      `SELECT id, sender_id, receiver_id, content, created_at, read_at
       FROM messages
       WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
       ORDER BY id DESC
       LIMIT ?`,
      userId,
      otherId,
      otherId,
      userId,
      limit,
    );

    return rows
      .map((r) => ({
        id: r.id,
        fromMe: r.sender_id === userId,
        content: r.content,
        at: r.created_at,
        readAt: r.read_at,
      }))
      .reverse();
  }

  /** 打开某个会话后调用：把对方发给我的未读消息标为已读。 */
  async markConversationRead(userId, otherId) {
    return (
      await db.run(
        `UPDATE messages SET read_at = ?
       WHERE receiver_id = ? AND sender_id = ? AND read_at IS NULL`,
        this.#nowIso(),
        userId,
        otherId,
      )
    ).changes;
  }

  /** 未读私信总数（导航条红点用，上限 99）。 */
  async countUnreadMessages(userId) {
    const row = await db.get('SELECT COUNT(*) AS c FROM messages WHERE receiver_id = ? AND read_at IS NULL', userId);
    return Math.min(row?.c ?? 0, 99);
  }
}

export const socialService = new SocialService();
