import crypto from 'node:crypto';
import { db } from './db.js';
import { authService } from './auth.js';
import { SESSION_TTL_DAYS, PASSWORD_MIN, BIO_MAX } from './config.js';
import { coinService } from './coins.js';
// 用户名就是用户空间的路径段（/qwq/<用户名>/…），所以注册时必填。
// 规则与站名一致，但额外避开保留字（目前只有前缀本身）。
import { nameValidator } from './names.js';

export class UserService {
  #nowIso() {
    return new Date().toISOString();
  }

  #isoInDays(days) {
    return new Date(Date.now() + days * 86400_000).toISOString();
  }

  /** LIKE 里的 % _ \ 要转义，否则用户搜 `a_b` 会被当成通配符。 */
  #escapeLike(s) {
    return String(s).replace(/[\\%_]/g, (c) => '\\' + c);
  }

  /** 去掉 password_hash，任何要发给客户端或渲染到页面的用户对象都必须先过这里。 */
  publicUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      username: row.username,
      isAdmin: row.is_admin === 1,
      status: row.status,
      bio: row.bio ?? '',
      coins: Number(row.coin_balance ?? 0),
      createdAt: row.created_at,
    };
  }

  async findUserById(id) {
    return (await db.get('SELECT * FROM users WHERE id = ?', id)) ?? null;
  }

  /** 登录标识可以是邮箱，也可以是用户名（管理员用的是 admin）。 */
  async findUserByLogin(login) {
    const value = String(login ?? '').trim();
    if (!value) return null;

    return (
      (await db.get('SELECT * FROM users WHERE email = ? OR username = ?', value, value)) ?? null
    );
  }

  isValidUsername(username) {
    return nameValidator.checkUsername(username).ok;
  }

  /** 注册用：创建用户（用户名必填，冲突抛 code === 'NAME_TAKEN'）。
   *  建号与注册赠币在同一个事务里，不会出现「账号建好了但币没发」。 */
  async createUser({ email, username, password, isAdmin = false }) {
    const checked = nameValidator.checkUsername(username);
    if (!checked.ok) {
      throw Object.assign(new Error(checked.reason), { code: 'BAD_NAME' });
    }

    let userId;
    try {
      userId = await db.withTransaction(async (tx) => {
        const result = await tx.run(
          `INSERT INTO users (email, username, password_hash, is_admin, status, created_at)
           VALUES (?, ?, ?, ?, 'active', ?)`,
          email.trim().toLowerCase(),
          checked.name,
          authService.hashPassword(password),
          isAdmin ? 1 : 0,
          this.#nowIso(),
        );
        const id = Number(result.lastInsertRowid);
        await coinService.grantRegisterBonus(tx, id);
        return id;
      });
    } catch (err) {
      if (db.isDuplicateError(err)) {
        throw Object.assign(new Error('这个用户名已经被使用了'), { code: 'NAME_TAKEN' });
      }
      throw err;
    }

    return this.findUserById(userId);
  }

  async authenticate(login, password) {
    const user = await this.findUserByLogin(login);
    if (!user) return null;
    if (!authService.verifyPassword(password, user.password_hash)) return null;
    return user;
  }

  /**
   * 后台用户列表：支持按 ID / 用户名搜索，带分页。
   *
   * 搜索口径（后台只做这两种，够用就行）：
   *  - 纯数字 → 只按 ID 精确匹配（输 15 不该把 id=15x 全捞出来）
   *  - 其它   → 按用户名模糊匹配（大小写不敏感，LIKE 在 MySQL 默认排序规则下就不敏感）
   * 两条是「或」的关系：输 `141` 既能命中 id=141，也能命中用户名里含 141 的。
   *
   * @param {{limit?:number, offset?:number, q?:string}} opt
   */
  async listUsers({ limit = 200, offset = 0, q = '' } = {}) {
    const kw = String(q ?? '').trim();
    if (!kw) {
      return db.all('SELECT * FROM users ORDER BY id DESC LIMIT ? OFFSET ?', limit, offset);
    }

    const like = '%' + this.#escapeLike(kw) + '%';
    return db.all(
      `SELECT * FROM users
        WHERE username LIKE ? ESCAPE '\\\\'
           OR (? REGEXP '^[0-9]+$' AND id = CAST(? AS UNSIGNED))
        ORDER BY id DESC
        LIMIT ? OFFSET ?`,
      like, kw, kw, limit, offset,
    );
  }

  async setUserStatus(id, status) {
    return (await db.run('UPDATE users SET status = ? WHERE id = ?', status, id)).changes;
  }

  // ---------------------------------------------------------------- 账号自助设置

  // 用户名就是用户空间的路径段（/qwq/<用户名>/…），规则与站名一致，另外避开保留字。
  // 注意不给 null：注册时必须填。

  /** 设置用户名（改名）。冲突抛 code === 'NAME_TAKEN'。 */
  async setUsername(userId, username) {
    const checked = nameValidator.checkUsername(username);
    if (!checked.ok) {
      throw Object.assign(new Error(checked.reason), { code: 'BAD_NAME' });
    }

    const taken = await db.get('SELECT 1 FROM users WHERE username = ? AND id != ?', checked.name, userId);
    if (taken) {
      throw Object.assign(new Error('这个用户名已经被使用了'), { code: 'NAME_TAKEN' });
    }

    await db.run('UPDATE users SET username = ? WHERE id = ?', checked.name, userId);
    return checked.name;
  }

  /** 保存个人简介（或想说的话）。空值表示清除，超长抛 BIO_TOO_LONG。 */
  async setBio(userId, bio) {
    const value = String(bio ?? '').trim();
    if (value.length > BIO_MAX) {
      throw Object.assign(new Error(`简介最多 ${BIO_MAX} 字`), { code: 'BIO_TOO_LONG' });
    }

    await db.run('UPDATE users SET bio = ? WHERE id = ?', value, userId);
    return value;
  }

  /** 修改密码。旧密码不对抛 WRONG_PASSWORD，太短抛 PASSWORD_TOO_SHORT。 */
  async changePassword(userId, currentPassword, newPassword) {
    const row = await this.findUserById(userId);
    if (!row) throw Object.assign(new Error('用户不存在'), { code: 'NO_USER' });

    if (!authService.verifyPassword(String(currentPassword ?? ''), row.password_hash)) {
      throw Object.assign(new Error('当前密码不正确'), { code: 'WRONG_PASSWORD' });
    }

    const next = String(newPassword ?? '');
    if (next.length < PASSWORD_MIN) {
      throw Object.assign(new Error(`新密码至少 ${PASSWORD_MIN} 位`), {
        code: 'PASSWORD_TOO_SHORT',
      });
    }

    await db.run('UPDATE users SET password_hash = ? WHERE id = ?', authService.hashPassword(next), userId);
  }

  async countUsers() {
    return (await db.get('SELECT COUNT(*) AS c FROM users')).c;
  }

  /** 和 listUsers 同一搜索口径的用户总数，供翻页器算页数。 */
  async countUsersMatching(q = '') {
    const kw = String(q ?? '').trim();
    if (!kw) return this.countUsers();

    const like = '%' + this.#escapeLike(kw) + '%';
    const row = await db.get(
      `SELECT COUNT(*) AS c FROM users
        WHERE username LIKE ? ESCAPE '\\\\'
           OR (? REGEXP '^[0-9]+$' AND id = CAST(? AS UNSIGNED))`,
      like, kw, kw,
    );
    return row.c;
  }

  /**
   * 注销账号：删 users 一行。
   * sites / site_files / sessions / comments / likes / favorites / follows /
   * view_history / messages / mcp_tokens 全靠外键 ON DELETE CASCADE 一起清掉，
   * 用户空间 /qwq/<用户名>/ 下的所有站点随之消失。
   */
  async deleteAccount(userId) {
    return (await db.run('DELETE FROM users WHERE id = ?', userId)).changes;
  }

  async countAdmins() {
    return (await db.get('SELECT COUNT(*) AS c FROM users WHERE is_admin = 1')).c;
  }

  /** 直接改密码（调用方负责先完成身份验证）。 */
  async updateUserPassword(id, newPassword) {
    await db.run('UPDATE users SET password_hash = ? WHERE id = ?', authService.hashPassword(newPassword), id);
  }

  // ---------------------------------------------------------------- 会话

  async createSession(userId) {
    const token = authService.createToken();
    await db.run(
      'INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      token,
      userId,
      this.#nowIso(),
      this.#isoInDays(SESSION_TTL_DAYS),
    );
    return token;
  }

  async findSessionUser(token) {
    if (!token) return null;

    return (
      (await db.get(
        `SELECT u.* FROM sessions s
           JOIN users u ON u.id = s.user_id
           WHERE s.token = ? AND s.expires_at > ?`,
        token,
        this.#nowIso(),
      )) ?? null
    );
  }

  async deleteSession(token) {
    if (!token) return;
    await db.run('DELETE FROM sessions WHERE token = ?', token);
  }

  async deleteExpiredSessions() {
    return (await db.run('DELETE FROM sessions WHERE expires_at <= ?', this.#nowIso())).changes;
  }

  /**
   * 踢掉某个用户的其他会话。找回密码后不带 keepToken（全部失效）；
   * 用户自己改密码时传当前会话 token，免得把自己也踢下线。
   */
  async deleteOtherSessions(userId, keepToken = null) {
    if (keepToken) {
      return (await db.run('DELETE FROM sessions WHERE user_id = ? AND token <> ?', userId, keepToken)).changes;
    }
    return (await db.run('DELETE FROM sessions WHERE user_id = ?', userId)).changes;
  }

  // ---------------------------------------------------------------- 管理员种子

  /**
   * 数据库里一个管理员都没有时，创建默认管理员。
   * 已存在则什么都不做，所以改过密码之后重启不会被覆盖回去。
   */
  async ensureAdminAccount() {
    if ((await this.countAdmins()) > 0) return null;

    const email = process.env.ADMIN_EMAIL ?? 'admin@minepage.local';
    const username = process.env.ADMIN_USERNAME ?? 'admin';
    // 不再用固定的兜底口令（'123' 那种）。没配 ADMIN_PASSWORD 就随机生成一串，
    // 由启动日志打印一次 —— 既避免可被直接猜到的管理员账号，也不把口令写进代码和仓库。
    // 一键部署（Docker）时由 deploy 脚本注入 ADMIN_PASSWORD，随机口令仍留作兜底。
    const generated = !process.env.ADMIN_PASSWORD;
    const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('hex');

    await this.createUser({ email, username, password, isAdmin: true });
    return { email, username, password, generated };
  }
}

export const userService = new UserService();
