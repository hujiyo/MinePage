// 从 server.js 拆分出来的 AdminController。
import { userService } from '../users.js';
import { siteService } from '../sites.js';
import { modelRegistry } from '../agent/models.js';
import { secretVault } from '../agent/crypto.js';
import { bannerService, MAX_BANNERS } from '../banners.js';

export class AdminController {
/** 后台两张表共用的分页尺寸：默认每页 10 条。 */
static ADMIN_PAGE_SIZE = 10;

/** 模型 id 规则：小写字母开头，字母数字和 - . _，最长 64。会话表存的就是它。 */
static MODEL_ID_RE = /^[a-z][a-z0-9._-]{0,63}$/;

constructor({ response, body, auth }) {
  this.response = response;
  this.body = body;
  this.auth = auth;
}

/**
 * 从 ?page / ?size / ?q 里读出分页参数。
 * q 是搜索词：纯数字按 ID 精确匹配，其它按用户名模糊匹配（口径在 lib 的查询里）。
 */
adminPageParams(url) {
  const size = Math.min(100, Math.max(1, Number(url.searchParams.get('size')) || AdminController.ADMIN_PAGE_SIZE));
  const q = String(url.searchParams.get('q') ?? '').trim().slice(0, 50);
  return { size, q };
}

/** 按 total/size 把越界的 page 钳回合法范围，并算出页数。 */
clampAdminPage(rawPage, total, size) {
  const pages = Math.max(1, Math.ceil(total / size));
  // 越界钳到边界：删掉最后一条后停在末尾那页不会看到空白表
  const page = Math.min(pages, Math.max(1, Number(rawPage) || 1));
  return { page, pages };
}

async handleAdminUsers(req, res) {
  if (!(await this.auth.requireAdmin(req, res))) return;

  const url = new URL(req.url, 'http://internal');
  const { size, q } = this.adminPageParams(url);
  const total = await userService.countUsersMatching(q);
  const { page, pages } = this.clampAdminPage(url.searchParams.get('page'), total, size);

  this.response.sendJson(res, 200, {
    ok: true,
    total,
    page,
    size,
    pages,
    q,
    users: (await userService.listUsers({ limit: size, offset: (page - 1) * size, q })).map((user) => userService.publicUser(user)),
  });
}

async handleAdminUserStatus(req, res, [id]) {
  const admin = await this.auth.requireAdmin(req, res);
  if (!admin) return;

  const targetId = Number(id);
  if (targetId === admin.id) {
    this.response.sendJson(res, 400, { ok: false, message: '不能封禁自己' });
    return;
  }

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const status = body.status === 'banned' ? 'banned' : 'active';
  const changes = await userService.setUserStatus(targetId, status);

  if (changes === 0) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个用户' });
    return;
  }

  this.response.sendJson(res, 200, { ok: true, id: targetId, status });
}

async handleAdminSites(req, res) {
  if (!(await this.auth.requireAdmin(req, res))) return;

  const url = new URL(req.url, 'http://internal');
  const { size, q } = this.adminPageParams(url);
  const total = await siteService.countAllSites(q);
  const { page, pages } = this.clampAdminPage(url.searchParams.get('page'), total, size);

  this.response.sendJson(res, 200, {
    ok: true,
    total,
    page,
    size,
    pages,
    q,
    sites: await siteService.listAllSites({ limit: size, offset: (page - 1) * size, q }),
  });
}

async handleAdminSiteStatus(req, res, [id]) {
  if (!(await this.auth.requireAdmin(req, res))) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const status = body.status === 'offline' ? 'offline' : 'active';
  const changes = await siteService.setSiteStatus(Number(id), status);

  if (changes === 0) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个页面' });
    return;
  }

  this.response.sendJson(res, 200, { ok: true, id: Number(id), status });
}

async handleAdminDeleteSite(req, res, [id]) {
  if (!(await this.auth.requireAdmin(req, res))) return;

  const changes = await siteService.deleteSite(Number(id));
  if (changes === 0) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个页面' });
    return;
  }

  this.response.sendJson(res, 200, { ok: true, id: Number(id) });
}

/** GET /api/admin/models：全部模型（含停用的）+ 加密能力状态。 */
async handleAdminModels(req, res) {
  if (!(await this.auth.requireAdmin(req, res))) return;

  const models = await modelRegistry.adminModelList();
  // 顺带把「几个会话在用」带出来：管理员删之前心里有数
  const withUsage = await Promise.all(
    models.map(async (m) => ({ ...m, threadCount: await modelRegistry.countThreadsUsingModel(m.id) })),
  );

  this.response.sendJson(res, 200, {
    ok: true,
    models: withUsage,
    // 没配 MODEL_SECRET 时后台存不了 key，前端据此禁掉「保存」并给出提示
    canEncrypt: secretVault.canEncrypt(),
    // 只支持这一种协议，前端下拉框就一个选项
    apis: [{ id: 'openai-completions', label: 'OpenAI Chat Completions' }],
  });
}

/**
 * POST /api/admin/models：新建 / 更新一个模型。
 *
 * key 的处理有三态，很容易写错：
 *   - 字段不传（undefined）→ 保持库里原有的 key 不动
 *   - 传空字符串          → 清空 key
 *   - 传非空字符串        → 重新加密后写入
 * 这样后台编辑别的字段时不会因为没重填 key 就被抹掉。
 */
async handleAdminModelSave(req, res) {
  if (!(await this.auth.requireAdmin(req, res))) return;

  const url = new URL(req.url, 'http://internal');
  const body = await this.body.readBody(req, res);
  if (!body) return;

  // 路径里带 id 就是编辑，否则从请求体取（新建）
  const id = String(url.searchParams.get('id') ?? body.id ?? '').trim();
  if (!AdminController.MODEL_ID_RE.test(id)) {
    this.response.sendJson(res, 400, {
      ok: false,
      message: '模型 ID 只能用小写字母开头，包含字母、数字和 - . _，最长 64 位',
    });
    return;
  }

  const label = String(body.label ?? '').trim().slice(0, 80);
  if (!label) {
    this.response.sendJson(res, 400, { ok: false, message: '显示名称不能为空' });
    return;
  }

  const baseURL = String(body.baseURL ?? '').trim().slice(0, 500);
  if (!baseURL) {
    this.response.sendJson(res, 400, { ok: false, message: 'API 地址不能为空' });
    return;
  }
  if (!/^https?:\/\//i.test(baseURL)) {
    this.response.sendJson(res, 400, { ok: false, message: 'API 地址要以 http:// 或 https:// 开头' });
    return;
  }

  const api = String(body.api ?? 'openai-completions').trim();
  if (api !== 'openai-completions') {
    this.response.sendJson(res, 400, { ok: false, message: '目前只支持 OpenAI Chat Completions 协议' });
    return;
  }

  // 模型 id 不给就沿用配置 id（绝大多数情况两者相同）
  const modelName = String(body.model ?? '').trim().slice(0, 120) || id;

  // 传了非空 key 但服务端没有主密钥 → 提前拦住，别等到写库时才炸
  const hasNewKey = typeof body.apiKey === 'string' && body.apiKey.trim() !== '';
  if (hasNewKey && !secretVault.canEncrypt()) {
    this.response.sendJson(res, 400, {
      ok: false,
      message: '服务器没有配置 MODEL_SECRET，无法加密保存 API Key。请联系运维在环境变量里加一行再试。',
      code: 'NO_SECRET',
    });
    return;
  }

  try {
    await modelRegistry.upsertModel({
      id,
      label,
      hint: String(body.hint ?? '').trim().slice(0, 200),
      provider: String(body.provider ?? '').trim().slice(0, 60),
      baseURL,
      api,
      model: modelName,
      // 只有显式传了字符串才动 key（三态见上方注释）
      apiKey: typeof body.apiKey === 'string' ? body.apiKey.trim() : undefined,
      supportsTools: body.supportsTools !== false,
      supportsVision: body.supportsVision !== false,
      reasoning: Boolean(body.reasoning),
      contextWindow: Number(body.contextWindow) || 128_000,
      maxOutput: Number(body.maxOutput) || 8_192,
      enabled: body.enabled !== false,
    });
  } catch (err) {
    if (err.code === 'NO_SECRET') {
      this.response.sendJson(res, 400, { ok: false, message: err.message, code: 'NO_SECRET' });
      return;
    }
    console.error('[admin-model-save]', err);
    this.response.sendJson(res, 500, { ok: false, message: '保存失败了，稍后再试' });
    return;
  }

  this.response.sendJson(res, 200, { ok: true, id });
}

/** PUT /api/admin/models/:id/enabled：启用 / 停用。 */
async handleAdminModelToggle(req, res, [id]) {
  if (!(await this.auth.requireAdmin(req, res))) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const cfg = modelRegistry.resolveModel(decodeURIComponent(id));
  if (!cfg) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个模型' });
    return;
  }

  await modelRegistry.upsertModel({ ...cfg, enabled: Boolean(body.enabled) });
  this.response.sendJson(res, 200, { ok: true, id: cfg.id, enabled: Boolean(body.enabled) });
}

/** PUT /api/admin/models/:id/default：设为默认模型（全局唯一）。 */
async handleAdminModelSetDefault(req, res, [id]) {
  if (!(await this.auth.requireAdmin(req, res))) return;

  const clean = decodeURIComponent(id);
  if (!modelRegistry.resolveModel(clean)) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个模型' });
    return;
  }

  await modelRegistry.setDefaultModel(clean);
  this.response.sendJson(res, 200, { ok: true, defaultModel: clean });
}

/** PUT /api/admin/models/:id/compact：设为压缩专用模型（全局唯一，null 表示跟随默认）。 */
async handleAdminModelSetCompact(req, res, [id]) {
  if (!(await this.auth.requireAdmin(req, res))) return;

  const clean = decodeURIComponent(id);
  if (clean && !modelRegistry.resolveModel(clean)) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个模型' });
    return;
  }

  await modelRegistry.setCompactModel(clean || null);
  this.response.sendJson(res, 200, { ok: true, compactModel: modelRegistry.compactModelId() });
}

/** DELETE /api/admin/models/:id：删掉一个模型。正在用它的会话会在下次发消息时报错。 */
async handleAdminModelDelete(req, res, [id]) {
  if (!(await this.auth.requireAdmin(req, res))) return;

  const clean = decodeURIComponent(id);
  const wasDefault = modelRegistry.defaultModelId() === clean;
  const usedBy = await modelRegistry.countThreadsUsingModel(clean);

  const changes = await modelRegistry.deleteModel(clean);
  if (changes === 0) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个模型' });
    return;
  }

  // 删掉的是默认模型：自动把默认位挪给剩下的第一个可用模型，
  // 否则新会话会落到「没有默认模型」的状态，用户一进来就报错
  let newDefault = null;
  if (wasDefault) {
    const next = modelRegistry.allModels().find((m) => m.enabled && modelRegistry.isModelReady(m.id)) ?? modelRegistry.allModels().find((m) => m.enabled);
    if (next) {
      await modelRegistry.setDefaultModel(next.id);
      newDefault = next.id;
    }
  }

  this.response.sendJson(res, 200, { ok: true, id: clean, usedBy, newDefault });
}

/** 首页轮播数据：公开接口，只回启用中且站点在线的。 */
async handleBannersPublic(req, res) {
  this.response.sendJson(res, 200, { ok: true, banners: await bannerService.listPublicBanners() });
}

/** 后台：全部轮播位（含停用），连同可选的站点清单一起给，方便下拉选。 */
async handleAdminBanners(req, res) {
  if (!(await this.auth.requireAdmin(req, res))) return;

  this.response.sendJson(res, 200, {
    ok: true,
    max: MAX_BANNERS,
    banners: await bannerService.listAllBanners(),
    // 可选的站点：只列在线的，按作者名+站名排，下拉里好找
    sites: (await siteService.listAllSites({ limit: 500 }))
      .filter((s) => s.status === 'active')
      .map((s) => ({
        id: s.id,
        name: s.name,
        owner: s.owner_username ?? '',
        label: `/${s.owner_username ?? '?'}/${s.name}`,
      })),
  });
}

/** 解析一条轮播位的请求体；不合法时已回响应并返回 null。 */
parseBannerBody(body) {
  const siteId = Number(body.siteId);
  if (!Number.isInteger(siteId) || siteId <= 0) {
    return { error: '先选一个页面' };
  }

  const title = String(body.title ?? '').trim();
  const subtitle = String(body.subtitle ?? '').trim();
  if (title.length > 120) return { error: '标题最多 120 字' };
  if (subtitle.length > 200) return { error: '副标题最多 200 字' };

  const sortOrder = Number(body.sortOrder);
  return {
    value: {
      siteId,
      title,
      subtitle,
      sortOrder: Number.isFinite(sortOrder) ? Math.trunc(sortOrder) : 0,
      enabled: body.enabled === undefined ? true : Boolean(body.enabled),
    },
  };
}

async handleAdminBannerCreate(req, res) {
  if (!(await this.auth.requireAdmin(req, res))) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const parsed = this.parseBannerBody(body);
  if (parsed.error) {
    this.response.sendJson(res, 400, { ok: false, message: parsed.error });
    return;
  }
  if (!(await siteService.findSiteHeaderById(parsed.value.siteId))) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个页面' });
    return;
  }

  try {
    const banner = await bannerService.createBanner(parsed.value);
    this.response.sendJson(res, 201, { ok: true, banner });
  } catch (err) {
    if (err.code === 'TOO_MANY_BANNERS') {
      this.response.sendJson(res, 409, { ok: false, message: err.message });
      return;
    }
    throw err;
  }
}

async handleAdminBannerUpdate(req, res, [id]) {
  if (!(await this.auth.requireAdmin(req, res))) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const parsed = this.parseBannerBody(body);
  if (parsed.error) {
    this.response.sendJson(res, 400, { ok: false, message: parsed.error });
    return;
  }
  if (!(await siteService.findSiteHeaderById(parsed.value.siteId))) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个页面' });
    return;
  }

  const changes = await bannerService.updateBanner(Number(id), parsed.value);
  if (changes === 0) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个轮播位' });
    return;
  }

  this.response.sendJson(res, 200, { ok: true, banner: await bannerService.findBannerById(Number(id)) });
}

async handleAdminBannerDelete(req, res, [id]) {
  if (!(await this.auth.requireAdmin(req, res))) return;

  if (await bannerService.deleteBanner(Number(id)) === 0) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个轮播位' });
    return;
  }

  this.response.sendJson(res, 200, { ok: true, id: Number(id) });
}
}
