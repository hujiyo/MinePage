// 从 server.js 拆分出来的 AccountController。
import { SESSION_TTL_DAYS, PASSWORD_MIN } from '../config.js';
import { nameValidator } from '../names.js';
import { authService } from '../auth.js';
import { userService } from '../users.js';
import { verificationService } from '../verification.js';
import { socialService } from '../social.js';
import { coinService } from '../coins.js';

export class AccountController {
// ---------------------------------------------------------------- 验证码与密码
static CODE_PATTERN = /^\d{6}$/;

constructor({ response, body, auth }) {
  this.response = response;
  this.body = body;
  this.auth = auth;
}

// ---------------------------------------------------------------- 账号接口
async handleMe(req, res) {
  const user = await this.auth.currentUser(req);
  // 登录用户附带未读通知数 / 未读私信数，导航条不用额外请求。
  // 每日首次访问的赠币也在这里发：热路径上当天已领过就只有一次只读查询。
  const daily = user ? await coinService.claimDailyCoin(user.id) : null;
  this.response.sendJson(res, 200, {
    ok: true,
    user: user ? { ...user, coins: daily.balance } : null,
    unread: user ? await socialService.countUnread(user.id) : 0,
    unreadMessages: user ? await socialService.countUnreadMessages(user.id) : 0,
  });
}

async handleLogin(req, res) {
  const body = await this.body.readBody(req, res);
  if (!body) return;

  const user = await userService.authenticate(String(body.login ?? '').trim(), String(body.password ?? ''));

  if (!user) {
    this.response.sendJson(res, 401, { ok: false, message: '账号或密码不对' });
    return;
  }
  if (user.status !== 'active') {
    this.response.sendJson(res, 403, { ok: false, message: '这个账号已被封禁' });
    return;
  }

  const token = await userService.createSession(user.id);
  this.response.setSessionCookie(res, token, SESSION_TTL_DAYS * 86400);

  this.response.sendJson(res, 200, { ok: true, user: userService.publicUser(user) });
}

async handleLogout(req, res) {
  await userService.deleteSession(this.auth.sessionToken(req));
  this.response.setSessionCookie(res, '', 0);
  this.response.sendJson(res, 200, { ok: true });
}

/**
 * 发验证码。purpose:
 *   register — 注册新邮箱，邮箱不能已被注册
 *   reset    — 找回密码，邮箱不存在时静默不发（回复统一，防探测）
 *   change   — 已登录用户给自己绑定的邮箱发
 */
async handleSendCode(req, res) {
  const body = await this.body.readBody(req, res);
  if (!body) return;

  const purpose = String(body.purpose ?? '');

  if (purpose === 'register' || purpose === 'reset') {
    const email = String(body.email ?? '').trim().toLowerCase();
    if (!authService.looksLikeEmail(email)) {
      this.response.sendJson(res, 400, { ok: false, message: '邮箱格式不对' });
      return;
    }

    if (purpose === 'register') {
      if (await userService.findUserByLogin(email)) {
        this.response.sendJson(res, 409, { ok: false, message: '这个邮箱已经注册过了' });
        return;
      }
      const result = await verificationService.issueCode(email, purpose);
      if (!result.ok) {
        this.response.sendJson(res, 429, { ok: false, message: result.message });
        return;
      }
      this.response.sendJson(res, 200, { ok: true, dev: result.dev });
      return;
    }

    // reset：不管邮箱存不存在，回复都一样，避免被人拿来探测哪些邮箱注册过
    const user = await userService.findUserByLogin(email);
    if (user) await verificationService.issueCode(email, purpose);
    this.response.sendJson(res, 200, { ok: true });
    return;
  }

  if (purpose === 'change') {
    const user = await this.auth.requireLogin(req, res);
    if (!user) return;

    const result = await verificationService.issueCode(user.email, purpose);
    if (!result.ok) {
      this.response.sendJson(res, 429, { ok: false, message: result.message });
      return;
    }
    this.response.sendJson(res, 200, { ok: true, dev: result.dev });
    return;
  }

  this.response.sendJson(res, 400, { ok: false, message: '未知的验证码用途' });
}

/** 注册：现在必须带邮箱验证码。 */
async handleRegister(req, res) {
  const body = await this.body.readBody(req, res);
  if (!body) return;

  const email = String(body.email ?? '').trim().toLowerCase();
  const password = String(body.password ?? '');
  const code = String(body.code ?? '').trim();

  if (!authService.looksLikeEmail(email)) {
    this.response.sendJson(res, 400, { ok: false, message: '邮箱格式不对' });
    return;
  }
  // 用户名就是 /qwq/<用户名>/ 这段路径，注册时必须定下来
  const checkedUsername = nameValidator.checkUsername(body.username);
  if (!checkedUsername.ok) {
    this.response.sendJson(res, 400, { ok: false, message: checkedUsername.reason });
    return;
  }
  if (password.length < PASSWORD_MIN) {
    this.response.sendJson(res, 400, { ok: false, message: `密码至少 ${PASSWORD_MIN} 位` });
    return;
  }
  if (!AccountController.CODE_PATTERN.test(code)) {
    this.response.sendJson(res, 400, { ok: false, message: '请输入 6 位邮箱验证码' });
    return;
  }
  if (await userService.findUserByLogin(email)) {
    this.response.sendJson(res, 409, { ok: false, message: '这个邮箱已经注册过了' });
    return;
  }
  if (await userService.findUserByLogin(checkedUsername.name)) {
    this.response.sendJson(res, 409, { ok: false, message: '这个用户名已经被使用了' });
    return;
  }

  const verified = await verificationService.consumeCode(email, 'register', code);
  if (!verified.ok) {
    this.response.sendJson(res, 400, { ok: false, message: verified.message });
    return;
  }

  let user;
  try {
    user = await userService.createUser({ email, username: checkedUsername.name, password });
  } catch (err) {
    if (err.code === 'NAME_TAKEN' || err.code === 'BAD_NAME') {
      this.response.sendJson(res, 409, { ok: false, message: err.message });
      return;
    }
    throw err;
  }
  const token = await userService.createSession(user.id);
  this.response.setSessionCookie(res, token, SESSION_TTL_DAYS * 86400);

  this.response.sendJson(res, 201, { ok: true, user: userService.publicUser(user) });
}

/** 找回密码第一步：要验证码。邮箱不存在时不报错，防探测。 */
async handleForgotPassword(req, res) {
  const body = await this.body.readBody(req, res);
  if (!body) return;

  const email = String(body.email ?? '').trim().toLowerCase();
  if (!authService.looksLikeEmail(email)) {
    this.response.sendJson(res, 400, { ok: false, message: '邮箱格式不对' });
    return;
  }

  if (await userService.findUserByLogin(email)) {
    await verificationService.issueCode(email, 'reset');
  }

  this.response.sendJson(res, 200, { ok: true });
}

/** 找回密码第二步：验证码 + 新密码。成功后该用户所有旧会话全部失效。 */
async handleResetPassword(req, res) {
  const body = await this.body.readBody(req, res);
  if (!body) return;

  const email = String(body.email ?? '').trim().toLowerCase();
  const code = String(body.code ?? '').trim();
  const password = String(body.password ?? '');

  if (!authService.looksLikeEmail(email) || !AccountController.CODE_PATTERN.test(code)) {
    this.response.sendJson(res, 400, { ok: false, message: '邮箱或验证码不对' });
    return;
  }
  if (password.length < PASSWORD_MIN) {
    this.response.sendJson(res, 400, { ok: false, message: `密码至少 ${PASSWORD_MIN} 位` });
    return;
  }

  const user = await userService.findUserByLogin(email);
  if (!user) {
    this.response.sendJson(res, 400, { ok: false, message: '验证码不对或已过期' });
    return;
  }

  const verified = await verificationService.consumeCode(email, 'reset', code);
  if (!verified.ok) {
    this.response.sendJson(res, 400, { ok: false, message: verified.message });
    return;
  }

  await userService.updateUserPassword(user.id, password);
  await userService.deleteOtherSessions(user.id);
  this.response.sendJson(res, 200, { ok: true });
}

/**
 * 登录用户改密码（账号设置页）：邮箱验证码 + 新密码。
 * currentPassword 保留为可选参数（兼容旧调用方 / 冒烟测试）：传了就校验当前密码，
 * 不传则只凭绑定邮箱收到的验证码改密。成功后踢掉其他设备的会话，保留当前这一个。
 */
async handleChangePassword(req, res) {
  const session = await this.auth.currentUser(req);
  if (!session) {
    this.response.sendJson(res, 401, { ok: false, message: '请先登录' });
    return;
  }

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const currentPassword = String(body.currentPassword ?? '');
  const code = String(body.code ?? '').trim();
  const newPassword = String(body.newPassword ?? '');

  if (newPassword.length < PASSWORD_MIN) {
    this.response.sendJson(res, 400, { ok: false, message: `新密码至少 ${PASSWORD_MIN} 位` });
    return;
  }

  const row = await userService.findUserById(session.id);
  if (!row) {
    this.response.sendJson(res, 401, { ok: false, message: '请先登录' });
    return;
  }
  if (currentPassword && !authService.verifyPassword(currentPassword, row.password_hash)) {
    this.response.sendJson(res, 400, { ok: false, message: '当前密码不对' });
    return;
  }
  if (authService.verifyPassword(newPassword, row.password_hash)) {
    this.response.sendJson(res, 400, { ok: false, message: '新密码不能和当前密码一样' });
    return;
  }

  if (!AccountController.CODE_PATTERN.test(code)) {
    this.response.sendJson(res, 400, { ok: false, message: '请输入 6 位邮箱验证码' });
    return;
  }
  const verified = await verificationService.consumeCode(row.email, 'change', code);
  if (!verified.ok) {
    this.response.sendJson(res, 400, { ok: false, message: verified.message });
    return;
  }

  await userService.updateUserPassword(row.id, newPassword);
  await userService.deleteOtherSessions(row.id, this.auth.sessionToken(req));
  this.response.sendJson(res, 200, { ok: true });
}

// ---------------------------------------------------------------- 账号自助设置接口
async handleAccountUsername(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  try {
    const username = await userService.setUsername(user.id, body.username);
    this.response.sendJson(res, 200, { ok: true, username });
  } catch (err) {
    if (err.code === 'BAD_NAME') {
      this.response.sendJson(res, 400, { ok: false, message: err.message });
      return;
    }
    if (err.code === 'NAME_TAKEN') {
      this.response.sendJson(res, 409, { ok: false, message: err.message });
      return;
    }
    throw err;
  }
}

async handleAccountPassword(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  try {
    await userService.changePassword(user.id, body.currentPassword, body.newPassword);
    this.response.sendJson(res, 200, { ok: true });
  } catch (err) {
    if (err.code === 'WRONG_PASSWORD' || err.code === 'PASSWORD_TOO_SHORT') {
      this.response.sendJson(res, 400, { ok: false, message: err.message });
      return;
    }
    throw err;
  }
}

/** 保存个人简介（个人中心的「想说的话」）。 */
async handleAccountBio(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  try {
    const bio = await userService.setBio(user.id, body.bio ?? null);
    this.response.sendJson(res, 200, { ok: true, bio });
  } catch (err) {
    if (err.code === 'BIO_TOO_LONG') {
      this.response.sendJson(res, 400, { ok: false, message: err.message });
      return;
    }
    throw err;
  }
}

/**
 * 注销账号：确认密码后删号。
 * sites / site_files / 社交数据 / 会话 / MCP 密钥全部由外键级联清空，
 * 用户空间 /qwq/<用户名>/ 下的一切随之消失。
 */
async handleAccountDelete(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const row = await userService.findUserById(user.id);
  if (!row || !authService.verifyPassword(String(body.password ?? ''), row.password_hash)) {
    this.response.sendJson(res, 400, { ok: false, message: '密码不对' });
    return;
  }
  if (row.is_admin === 1) {
    this.response.sendJson(res, 400, { ok: false, message: '管理员账号不能自助注销' });
    return;
  }

  await userService.deleteAccount(user.id);
  this.response.setSessionCookie(res, '', 0);
  this.response.sendJson(res, 200, { ok: true });
}
}
