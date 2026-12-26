// 从 server.js 拆分出来的 AuthGuard。
import { SESSION_COOKIE } from '../config.js';
import { authService } from '../auth.js';
import { userService } from '../users.js';

export class AuthGuard {
constructor({ response }) {
  this.response = response;
}

sessionToken(req) {
  return authService.parseCookies(req.headers.cookie)[SESSION_COOKIE] ?? null;
}

/** 取当前登录用户。封禁中的账号按未登录处理。 */
async currentUser(req) {
  const row = await userService.findSessionUser(this.sessionToken(req));
  if (!row) return null;
  if (row.status !== 'active') return null;
  return userService.publicUser(row);
}

/** 当前请求者是不是这个站的作者（草稿可见性判断用）。 */
async isSiteOwner(req, site) {
  const user = await this.currentUser(req);
  return Boolean(user) && (site.owner_id === user.id || user.isAdmin);
}

async requireLogin(req, res) {
  const user = await this.currentUser(req);
  if (!user) {
    this.response.sendJson(res, 401, { ok: false, message: '请先登录' });
    return null;
  }
  return user;
}

async requireAdmin(req, res) {
  const user = await this.requireLogin(req, res);
  if (!user) return null;
  if (!user.isAdmin) {
    this.response.sendJson(res, 403, { ok: false, message: '需要管理员权限' });
    return null;
  }
  return user;
}
}
