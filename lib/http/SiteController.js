// 从 server.js 拆分出来的 SiteController。
import { createHash } from 'node:crypto';
import { MAX_DRAFTS_PER_USER, MAX_HTML_BYTES, MAX_FILE_BYTES, MAX_FILES_PER_SITE, MAX_SITE_TOTAL_BYTES, MAX_ZIP_BYTES, MAX_COVER_BYTES, MAX_EXPORT_BYTES, MAX_USER_TOTAL_BYTES, SITE_TITLE_MAX, SITE_DESC_MAX, USER_SPACE_PREFIX } from '../config.js';
import { nameValidator } from '../names.js';
import { addressing } from '../addressing.js';
import { db } from '../db.js';
import { siteService, SITE_TAGS } from '../sites.js';
import { zipParser } from '../zip.js';
import { zipWriter } from '../zip-writer.js';
import { snapshotService } from '../agent/snapshot.js';
import { threadLifecycle } from '../agent/thread-lifecycle.js';
import { MAX_ATTACHMENTS_PER_MESSAGE, MAX_ATTACHMENT_BYTES } from '../agent/attachments.js';
import { coverService } from '../covers.js';
import { coinService } from '../coins.js';

export class SiteController {
/** 新建草稿时给一个能直接预览的占位页，省得工作区一打开就是 404。 */
static STARTER_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>还没有内容</title>
<style>
  html,body{height:100%;margin:0}
  body{display:grid;place-items:center;background:#0f1115;color:#e8eaed;
       font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
  .tip{text-align:center;max-width:28rem;padding:2rem}
  .tip h1{font-size:22px;margin:0 0 .6rem}
  .tip p{margin:0;color:#9aa0a8;font-size:14px}
</style>
</head>
<body>
<div class="tip">
  <h1>空白草稿</h1>
  <p>在左侧告诉 agent 你想要什么，或切到「代码」直接写。</p>
</div>
</body>
</html>`;

constructor({ response, body, auth }) {
  this.response = response;
  this.body = body;
  this.auth = auth;
}

// ---------------------------------------------------------------- 站点接口
async handleMySites(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const [sites, drafts, usedBytes] = await Promise.all([
    siteService.listSitesByOwner(user.id),
    siteService.listDraftSitesByOwner(user.id),
    siteService.userContentBytes(user.id),
  ]);
  const toClient = (s) => ({
    id: s.id,
    name: s.name,
    url: addressing.urlForSite(user.username, s.name),
    viewUrl: addressing.urlForView(user.username, s.name),
    title: s.title,
    description: s.description,
    tag: s.tag,
    tagLabel: siteService.siteTagLabel(s.tag),
    status: s.status,
    kind: s.file_count > 0 ? 'multi' : 'single',
    fileCount: s.file_count,
    // sites.size 只对单页站有意义（存 HTML 字节），多页站的内容全在 site_files。
    // 两者相加会把「import-templates 曾把文件总和也写进 sites.size」的老站算成两倍，
    // 所以有文件就只认文件（和 lib/sites.js 的 siteContentBytes 同一口径）。
    totalSize: s.file_count > 0 ? s.files_size : s.size,
    hasCover: Boolean(s.has_cover),
    createdAt: s.created_at,
    updatedAt: s.updated_at,
  });
  const mapped = sites.map(toClient);

  this.response.sendJson(res, 200, {
    ok: true,
    username: user.username,
    prefix: USER_SPACE_PREFIX,
    // 配额不是常量：硬币兑换会加名额，页面上的「已用 x / y」要跟着变
    quota: await coinService.siteQuota(user.id),
    coins: await coinService.coinBalance(user.id),
    // sites 仍然只装正式站（对外列表、后台、个人主页都靠它，草稿不在其中）；
    // 草稿单独走 drafts，创作页的草稿卡片用它
    sites: mapped,
    drafts: drafts.map(toClient),
    published: mapped.length,
    maxDrafts: MAX_DRAFTS_PER_USER,
    draftCount: drafts.length,
    // 上传上限随接口下发：前端不再各写一份数字，文案和真正生效的闸永远对得上
    limits: { ...this.uploadLimits(), storageUsedBytes: usedBytes },
    // 投稿页（站点还不存在）也要能选内容标签，所以词表跟着「我的站点」一起给
    tags: SITE_TAGS,
  });
}

async handleUpload(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const checked = nameValidator.checkName(body.name);
  if (!checked.ok) {
    this.response.sendJson(res, 400, { ok: false, message: checked.reason });
    return;
  }

  const html = body.html;
  if (typeof html !== 'string' || html.trim() === '') {
    this.response.sendJson(res, 400, { ok: false, message: '没有拿到文件内容' });
    return;
  }
  if (Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) {
    this.response.sendJson(res, 413, { ok: false, message: this.response.htmlTooBigMessage() });
    return;
  }

  try {
    const site = await siteService.createSite({ name: checked.name, html, ownerId: user.id });
    this.response.sendJson(res, 201, {
      ok: true,
      name: site.name,
      size: site.size,
      url: addressing.absoluteUrlForSite(this.response.originOf(req), user.username, site.name),
    });
  } catch (err) {
    if (err.code === 'NAME_TAKEN' || err.code === 'QUOTA_EXCEEDED' || err.code === 'STORAGE_EXCEEDED') {
      const status = { NAME_TAKEN: 409, QUOTA_EXCEEDED: 429, STORAGE_EXCEEDED: 413 }[err.code];
      this.response.sendJson(res, status, { ok: false, message: err.message });
      return;
    }
    console.error('[upload]', err);
    this.response.sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

/** 上传/覆盖站点里的一个文件。站点不存在时自动创建（入口页待补 index.html）。 */
async handleSiteFileUpload(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const checked = nameValidator.checkName(name);
  if (!checked.ok) {
    this.response.sendJson(res, 400, { ok: false, message: checked.reason });
    return;
  }

  const filePath = new URL(req.url, 'http://internal').searchParams.get('path');
  if (!filePath) {
    this.response.sendJson(res, 400, { ok: false, message: '缺少 ?path= 参数' });
    return;
  }
  if (!siteService.isValidSitePath(filePath)) {
    this.response.sendJson(res, 400, { ok: false, message: '文件路径不合法' });
    return;
  }

  let site = await siteService.findSiteHeaderByUsername(username, checked.name);
  if (!site) {
    // 建站只能建在自己名下：路径里的用户名必须就是自己，
    // 否则站点会建到自己的 id 上、地址却挂在别人名下
    if (username !== user.username) {
      this.response.sendJson(res, 403, { ok: false, message: '只能往自己的用户名下建站点' });
      return;
    }
    try {
      await siteService.createSite({ name: checked.name, html: '', ownerId: user.id });
      site = await siteService.findSiteHeaderByUsername(username, checked.name);
    } catch (err) {
      if (err.code === 'NAME_TAKEN' || err.code === 'QUOTA_EXCEEDED' || err.code === 'STORAGE_EXCEEDED') {
        const status = { NAME_TAKEN: 409, QUOTA_EXCEEDED: 429, STORAGE_EXCEEDED: 413 }[err.code];
        this.response.sendJson(res, status, { ok: false, message: err.message });
        return;
      }
      console.error('[site-file-upload]', err);
      this.response.sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
      return;
    }
  }
  if (site.owner_id !== user.id && !user.isAdmin) {
    this.response.sendJson(res, 403, { ok: false, message: '只能操作自己的站点' });
    return;
  }

  const content = await this.body.readFileBody(req, res, MAX_FILE_BYTES);
  if (!content) return;
  if (content.length === 0) {
    this.response.sendJson(res, 400, { ok: false, message: '文件内容是空的' });
    return;
  }

  const isNew = await siteService.getSiteFile(site.id, filePath) === null;
  if (isNew && await siteService.countSiteFiles(site.id) >= MAX_FILES_PER_SITE) {
    this.response.sendJson(res, 409, { ok: false, message: `站点文件太多啦，上限 ${MAX_FILES_PER_SITE} 个` });
    return;
  }
  // 单站 / 每人总容量：覆盖同名文件时把旧体积扣掉只算增量
  try {
    await siteService.assertStorageBudget(db, {
      ownerId: user.id, siteId: site.id, replacePath: filePath, incomingBytes: content.length,
    });
  } catch (err) {
    if (err.code === 'STORAGE_EXCEEDED') {
      this.response.sendJson(res, 413, { ok: false, message: err.message });
      return;
    }
    throw err;
  }

  // 手动保存也记一个版本。
  //
  // 语义变了（2026-11）：现在快照存的是「改完之后的状态点」，
  // 所以必须**先写文件再记版本**，否则记下来的还是旧内容。
  const saved = await siteService.upsertSiteFile(site.id, filePath, content);

  // 版本记录失败不影响保存本身（保存是主操作，版本是附加保障）
  const ver = await snapshotService.commitVersion({
    siteId: site.id,
    label: `手动编辑 ${filePath}`,
  }).catch(() => null);

  this.response.sendJson(res, isNew ? 201 : 200, {
    ok: true,
    path: saved.path,
    size: saved.size,
    version: ver ? { seq: ver.seq ?? null, kind: ver.kind, skipped: Boolean(ver.skipped), reason: ver.reason } : null,
  });
}

/**
 * POST /api/sites/:用户名/:站名/draft：开一个上传草稿（多文件上传的第一阶段）。
 * 草稿对外不可见，文件逐个写进去，全部成功后再调 /publish 一次性上线。
 * 同名草稿重复调用是幂等的（续传/重试）。
 */
async handleSiteDraft(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const checked = nameValidator.checkName(name);
  if (!checked.ok) {
    this.response.sendJson(res, 400, { ok: false, message: checked.reason });
    return;
  }
  if (username !== user.username) {
    this.response.sendJson(res, 403, { ok: false, message: '只能往自己的用户名下建站点' });
    return;
  }

  try {
    const draft = await siteService.openSiteDraft({ name: checked.name, ownerId: user.id });
    this.response.sendJson(res, draft.resumed ? 200 : 201, { ok: true, resumed: draft.resumed });
  } catch (err) {
    if (err.code === 'NAME_TAKEN') {
      this.response.sendJson(res, 409, { ok: false, message: err.message });
      return;
    }
    if (err.code === 'QUOTA_EXCEEDED') {
      this.response.sendJson(res, 429, { ok: false, message: err.message });
      return;
    }
    console.error('[site-draft]', err);
    this.response.sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

/**
 * POST /api/sites/:用户名/:站名/publish：把草稿一次性切成上线状态。
 * 校验入口 HTML 存在、文件数非零后在一个事务里翻转 status，失败则草稿保持原样（可续传）。
 */
async handleSitePublish(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const checked = nameValidator.checkName(name);
  if (!checked.ok) {
    this.response.sendJson(res, 400, { ok: false, message: checked.reason });
    return;
  }
  if (username !== user.username) {
    this.response.sendJson(res, 403, { ok: false, message: '只能操作自己的站点' });
    return;
  }

  try {
    const result = await siteService.publishDraftSite({ name: checked.name, ownerId: user.id });
    this.response.sendJson(res, 200, { ok: true, files: result.files ?? 0, already: Boolean(result.already) });
  } catch (err) {
    const status = { NOT_FOUND: 404, NO_FILES: 400, NO_ENTRY: 400, BAD_STATUS: 409 }[err.code];
    if (status) {
      this.response.sendJson(res, status, { ok: false, message: err.message });
      return;
    }
    console.error('[site-publish]', err);
    this.response.sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

/**
 * POST /api/sites/:用户名/:站名/publish 的分流口。两条路都叫 publish：
 *  - 投稿页：多文件逐个传完后打一次空 body 的 publish，把上传草稿切成 active
 *    （见 handleSitePublish / publishDraftSite，幂等，重复调用不报错）；
 *  - 工作区：带 JSON body（name/title/description/tag），把草稿发布成一张全新的
 *    正式站，草稿本身保留，可以反复发布（见 handleSitePublishDraft / publishDraft）。
 * 请求体只读一次，所以这里先按 Content-Type 判，再原样转交给对应的处理函数。
 */
async handleSitePublishDispatch(req, res, params) {
  const type = String(req.headers['content-type'] ?? '');
  const hasJsonBody = type.includes('application/json');
  if (hasJsonBody) return this.handleSitePublishDraft(req, res, params);
  return this.handleSitePublish(req, res, params);
}

/**
 * POST /api/sites/:用户名/:站名/zip：zip 直传整包发布（Netlify Drop 式交互）。
 * body 是 zip 字节流（≤ MAX_ZIP_BYTES），服务端零依赖解压后逐个入库：
 * 路径过滤（非法/垃圾/隐藏文件）→ 文件数与总容量校验 → upsert。
 * 跳过的条目在响应里列出前 20 条，方便前端提示「这些没进来」。
 */
async handleSiteZipUpload(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const checked = nameValidator.checkName(name);
  if (!checked.ok) {
    this.response.sendJson(res, 400, { ok: false, message: checked.reason });
    return;
  }

  const zipBuf = await this.body.readFileBody(req, res, MAX_ZIP_BYTES);
  if (!zipBuf) return;

  const site = await siteService.findSiteHeaderByUsername(username, checked.name);
  if (site && (site.owner_id !== user.id || username !== user.username) && !user.isAdmin) {
    this.response.sendJson(res, 403, { ok: false, message: '只能操作自己的站点' });
    return;
  }
  // 建站只能建在自己名下：路径里的用户名必须就是自己
  if (!site && username !== user.username) {
    this.response.sendJson(res, 403, { ok: false, message: '只能往自己的用户名下建站点' });
    return;
  }

  let parsed;
  try {
    parsed = zipParser.parseZip(zipBuf, {
      maxEntries: MAX_FILES_PER_SITE,
      maxEntryBytes: MAX_FILE_BYTES,
      maxTotalBytes: MAX_SITE_TOTAL_BYTES,
    });
  } catch (err) {
    this.response.sendJson(res, 400, { ok: false, message: 'zip 解不开：' + err.message });
    return;
  }

  try {
    const { saved, skipped, totalBytes } = await siteService.publishSiteZip({
      name: checked.name,
      ownerId: user.id,
      isAdmin: user.isAdmin,
      entries: parsed.entries,
      skipped: parsed.skipped,
    });
    this.response.sendJson(res, 201, {
      ok: true,
      saved,
      skipped: skipped.length,
      skipList: skipped.slice(0, 20),
      totalBytes,
    });
  } catch (err) {
    if (err.code === 'NO_FILES' || err.code === 'STORAGE_EXCEEDED') {
      this.response.sendJson(res, 400, {
        ok: false,
        message: err.code === 'STORAGE_EXCEEDED'
          ? err.message
          : 'zip 里没有可发布的文件' + (err.skipped.length ? `（${err.skipped.length} 个条目被跳过）` : ''),
        skipped: err.skipped.slice(0, 20),
      });
      return;
    }
    if (err.code === 'FORBIDDEN' || err.code === 'NAME_TAKEN' || err.code === 'QUOTA_EXCEEDED') {
      const status = err.code === 'FORBIDDEN' ? 403 : (err.code === 'NAME_TAKEN' ? 409 : 429);
      this.response.sendJson(res, status, { ok: false, message: err.message });
      return;
    }
    console.error('[site-zip-upload]', err);
    this.response.sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

/** 列出站点里的全部文件（不含内容）。站点的主人或管理员可看。 */
async handleSiteFilesList(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await siteService.findSiteHeaderByUsername(username, name);
  if (!site) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个站点' });
    return;
  }
  if (site.owner_id !== user.id && !user.isAdmin) {
    this.response.sendJson(res, 403, { ok: false, message: '只能查看自己的站点' });
    return;
  }

  this.response.sendJson(res, 200, {
    ok: true,
    total: await siteService.countSiteFiles(site.id),
    files: await siteService.listSiteFiles(site.id),
  });
}

/** 取一个站点（含 html），归属或管理员才放行；失败时已回响应并返回 null。 */
async ownSiteOrRespond(req, res, user, username, name) {
  const site = await siteService.findSiteByUsername(username, name);
  if (!site) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个站点' });
    return null;
  }
  if (site.owner_id !== user.id && !user.isAdmin) {
    this.response.sendJson(res, 403, { ok: false, message: '只能操作自己的站点' });
    return null;
  }
  return site;
}

/** 当前生效的上传上限，接口统一下发（投稿页 / 编辑页 / 校验文案共用）。 */
uploadLimits() {
  return {
    htmlBytes: MAX_HTML_BYTES,
    fileBytes: MAX_FILE_BYTES,
    filesPerSite: MAX_FILES_PER_SITE,
    siteTotalBytes: MAX_SITE_TOTAL_BYTES,
    userTotalBytes: MAX_USER_TOTAL_BYTES,
    zipBytes: MAX_ZIP_BYTES,
    // 对话图片：前端靠这几个数决定提示文案和归一化目标，不再各写一份
    attachBytes: MAX_ATTACHMENT_BYTES,
    attachPerMessage: MAX_ATTACHMENTS_PER_MESSAGE,
  };
}

/** 站点详情：单页站带 html，多页站带文件数，外加当前生效的上传上限。 */
async handleSiteDetail(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  const fileCount = await siteService.countSiteFiles(site.id);
  this.response.sendJson(res, 200, {
    ok: true,
    site: {
      id: site.id,
      name: site.name,
      url: addressing.urlForSite(user.username, site.name),
      viewUrl: addressing.urlForView(user.username, site.name),
      status: site.status,
      kind: fileCount > 0 ? 'multi' : 'single',
      fileCount,
      size: site.size,
      html: site.html,
      title: site.title,
      description: site.description,
      tag: site.tag,
      tagLabel: siteService.siteTagLabel(site.tag),
      hasCover: await coverService.siteHasCover(site.id),
      createdAt: site.created_at,
      updatedAt: site.updated_at,
    },
    tags: SITE_TAGS,
    // 编辑页的「单文件 ≤ x MB」和上传前预检都从这里读，别在前端再写一份数字
    limits: this.uploadLimits(),
  });
}

/** 保存站点元信息（标题 / 简介 / 内容标签，编辑页「站点设置」用）。 */
async handleSiteSaveMeta(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const title = String(body.title ?? '').trim();
  const description = String(body.description ?? '').trim();
  const tag = String(body.tag ?? '').trim();

  if (title.length > SITE_TITLE_MAX) {
    this.response.sendJson(res, 400, { ok: false, message: `站点标题最多 ${SITE_TITLE_MAX} 字` });
    return;
  }
  if (description.length > SITE_DESC_MAX) {
    this.response.sendJson(res, 400, { ok: false, message: `站点简介最多 ${SITE_DESC_MAX} 字` });
    return;
  }
  if (!siteService.isValidSiteTag(tag)) {
    this.response.sendJson(res, 400, { ok: false, message: '内容标签不对' });
    return;
  }

  await siteService.updateSiteMeta(site.id, { title, description, tag });
  this.response.sendJson(res, 200, { ok: true, title, description, tag, tagLabel: siteService.siteTagLabel(tag) });
}

/** 保存单页站的 HTML（编辑页的「保存」按钮）。 */
async handleSiteSaveHtml(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  if (await siteService.countSiteFiles(site.id) > 0) {
    this.response.sendJson(res, 400, {
      ok: false,
      message: '这是多页站点，请到下方文件列表里编辑单个文件',
    });
    return;
  }

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const html = String(body.html ?? '');
  if (html.trim() === '') {
    this.response.sendJson(res, 400, { ok: false, message: '内容是空的' });
    return;
  }
  if (Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) {
    this.response.sendJson(res, 413, { ok: false, message: this.response.htmlTooBigMessage() });
    return;
  }

  try {
    const size = await siteService.updateSiteHtml(site.id, html, site.owner_id);
    this.response.sendJson(res, 200, { ok: true, size });
  } catch (err) {
    if (err.code === 'STORAGE_EXCEEDED') {
      this.response.sendJson(res, 413, { ok: false, message: err.message });
      return;
    }
    throw err;
  }
}

/** 删除整个站点（site_files 由外键级联清掉）。 */
async handleSiteDelete(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  // 删站是级联的（site → agent_threads 有外键），但 checkpoint 表没有外键，
  // 所以先把会话列表查出来，删站后一个个清检查点。
  const threads = await siteService.listThreads(site.id).catch(() => []);
  await siteService.deleteSite(site.id);
  await threadLifecycle.deleteSiteCheckpoints(site.id, threads).catch(() => {});

  this.response.sendJson(res, 200, { ok: true });
}

/** 取一个站点文件的内容（文本文件才能在编辑页里编辑）。 */
async handleSiteFileContent(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  const filePath = new URL(req.url, 'http://internal').searchParams.get('path');
  if (!filePath || !siteService.isValidSitePath(filePath)) {
    this.response.sendJson(res, 400, { ok: false, message: '文件路径不合法' });
    return;
  }

  const content = await siteService.getSiteFile(site.id, filePath);
  if (!content) {
    this.response.sendJson(res, 404, { ok: false, message: '站点里没有这个文件' });
    return;
  }

  // 能无损转回 UTF-8 就当文本，否则标记 binary（前端只读、不允许编辑）
  const text = content.toString('utf8');
  const binary = content.includes(0) || !Buffer.from(text, 'utf8').equals(content);

  this.response.sendJson(res, 200, {
    ok: true,
    path: filePath,
    size: content.length,
    binary,
    content: binary ? content.toString('base64') : text,
  });
}

/** 删除站点里的一个文件。 */
async handleSiteFileDelete(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  const filePath = new URL(req.url, 'http://internal').searchParams.get('path');
  if (!filePath || !siteService.isValidSitePath(filePath)) {
    this.response.sendJson(res, 400, { ok: false, message: '文件路径不合法' });
    return;
  }

  // 手动删除也记一个版本（先删再记，记的是删完的状态）
  const changes = await siteService.removeSiteFile(site.id, filePath);
  if (changes === 0) {
    this.response.sendJson(res, 404, { ok: false, message: '站点里没有这个文件' });
    return;
  }

  await snapshotService.commitVersion({ siteId: site.id, label: `手动删除 ${filePath}` }).catch(() => {});

  this.response.sendJson(res, 200, { ok: true });
}

/**
 * POST /api/studio/drafts：建一张草稿站（status='draft'，不占站点配额）。
 * body {name?}：带了就用它当站名，没带就按时间戳生成一个。
 * 草稿统一走多文件模式，先落一个 index.html，预览 / 代码都有东西可看。
 */
async handleStudioDraftCreate(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const wanted = body.name === undefined || body.name === null
    ? ''
    : String(body.name).trim().toLowerCase();

  const name = wanted || `page-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const checked = nameValidator.checkName(name);
  if (!checked.ok) {
    this.response.sendJson(res, 400, { ok: false, message: checked.reason });
    return;
  }

  try {
    const site = await siteService.createSite({
      name: checked.name,
      html: '',
      ownerId: user.id,
      status: 'draft',
    });
    await siteService.upsertSiteFile(site.id, 'index.html', Buffer.from(SiteController.STARTER_HTML, 'utf8'));
    this.response.sendJson(res, 201, {
      ok: true,
      site: { id: site.id, name: site.name, status: site.status, url: addressing.urlForSite(user.username, site.name) },
      drafts: await siteService.countDraftsByOwner(user.id),
      maxDrafts: MAX_DRAFTS_PER_USER,
    });
  } catch (err) {
    if (err.code === 'NAME_TAKEN') {
      this.response.sendJson(res, 409, { ok: false, message: err.message });
      return;
    }
    if (err.code === 'DRAFT_QUOTA_EXCEEDED') {
      this.response.sendJson(res, 429, { ok: false, message: err.message });
      return;
    }
    console.error('[studio-draft-create]', err);
    this.response.sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

/** POST /api/sites/:用户名/:站名/publish：把草稿发布成一张全新的正式站（草稿保留）。 */
async handleSitePublishDraft(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await siteService.findSiteHeaderByUsername(username, name);
  if (!site) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个站点' });
    return;
  }
  if (site.owner_id !== user.id && !user.isAdmin) {
    this.response.sendJson(res, 403, { ok: false, message: '只能发布自己的草稿' });
    return;
  }

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const targetName = String(body.name ?? '').trim().toLowerCase();
  const checked = nameValidator.checkName(targetName);
  if (!checked.ok) {
    this.response.sendJson(res, 400, { ok: false, message: checked.reason });
    return;
  }

  const title = String(body.title ?? '').trim();
  const description = String(body.description ?? '').trim();
  const tag = String(body.tag ?? '').trim();

  if (title.length > SITE_TITLE_MAX) {
    this.response.sendJson(res, 400, { ok: false, message: `标题最多 ${SITE_TITLE_MAX} 字` });
    return;
  }
  if (description.length > SITE_DESC_MAX) {
    this.response.sendJson(res, 400, { ok: false, message: `简介最多 ${SITE_DESC_MAX} 字` });
    return;
  }
  if (!siteService.isValidSiteTag(tag)) {
    this.response.sendJson(res, 400, { ok: false, message: '内容标签不对' });
    return;
  }

  try {
    const created = await siteService.publishDraft({
      draftSiteId: site.id,
      ownerId: user.id,
      name: checked.name,
      title,
      description,
      tag,
    });
    this.response.sendJson(res, 201, {
      ok: true,
      site: {
        id: created.id,
        name: created.name,
        url: addressing.absoluteUrlForSite(this.response.originOf(req), user.username, created.name),
        viewUrl: addressing.urlForView(user.username, created.name),
      },
      fileCount: created.fileCount,
    });
  } catch (err) {
    if (err.code === 'NAME_TAKEN') {
      this.response.sendJson(res, 409, { ok: false, message: err.message });
      return;
    }
    if (err.code === 'QUOTA_EXCEEDED') {
      this.response.sendJson(res, 429, { ok: false, message: err.message });
      return;
    }
    if (err.code === 'NOT_DRAFT' || err.code === 'NOT_FOUND' || err.code === 'FORBIDDEN') {
      this.response.sendJson(res, 400, { ok: false, message: err.message });
      return;
    }
    console.error('[site-publish]', err);
    this.response.sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

/** 只允许操作自己名下的站点（草稿 / 对话都走这一层）。 */
async ownDraftOrRespond(req, res, user, username, name) {
  const site = await siteService.findSiteHeaderByUsername(username, name);
  if (!site) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个站点' });
    return null;
  }
  if (site.owner_id !== user.id && !user.isAdmin) {
    this.response.sendJson(res, 403, { ok: false, message: '只能操作自己的站点' });
    return null;
  }
  return site;
}

/** GET /api/sites/:u/:n/export：把整站打成 zip 下载（草稿和正式站都能导）。 */
async handleSiteExport(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  const list = await siteService.listSiteFiles(site.id);
  if (list.length === 0) {
    // 老的「单 HTML 站」内容存在 sites.html 里，没有 site_files
    const legacy = await siteService.findSiteByUsername(username, name);
    if (legacy && legacy.html && legacy.html.trim() !== '') {
      const buf = zipWriter.buildZip([{ path: 'index.html', content: Buffer.from(legacy.html, 'utf8') }]);
      this.response.sendZip(res, `${name}.zip`, buf);
      return;
    }
    this.response.sendJson(res, 404, { ok: false, message: '这个站点还没有文件可以导出' });
    return;
  }

  const entries = [];
  let total = 0;
  for (const f of list) {
    const content = await siteService.getSiteFile(site.id, f.path);
    if (content === null) continue;
    total += content.length;
    // 单次导出上限：再大就是几十分钟的下载，用户也不会用浏览器下这么大的站
    if (total > MAX_EXPORT_BYTES) {
      this.response.sendJson(res, 413, {
        ok: false,
        message: `站点太大了（超过 ${Math.round(MAX_EXPORT_BYTES / 1024 / 1024)} MB），暂时不支持在线导出`,
      });
      return;
    }
    entries.push({ path: f.path, content });
  }

  const buf = zipWriter.buildZip(zipWriter.withDirs(entries));
  this.response.sendZip(res, `${name}.zip`, buf);
}

/** 上传/覆盖卡片自定义封面：作者本人或管理员，≤ MAX_COVER_BYTES，按文件头嗅探类型。 */
async handleSiteCoverUpload(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  // 超限由 readFileBody 自己回 413（它会把多余的字节读干）
  const bytes = await this.body.readFileBody(req, res, MAX_COVER_BYTES);
  if (!bytes) return;
  if (bytes.length === 0) {
    this.response.sendJson(res, 400, { ok: false, message: '没有拿到图片内容' });
    return;
  }

  try {
    const { mime, size } = await coverService.setSiteCover(site.id, bytes);
    this.response.sendJson(res, 200, { ok: true, size, mime });
  } catch (err) {
    if (err.code === 'INVALID_IMAGE') {
      this.response.sendJson(res, 400, { ok: false, message: '只支持 png / jpg / webp / gif 图片' });
      return;
    }
    if (err.code === 'TOO_LARGE') {
      this.response.sendJson(res, 413, { ok: false, message: '封面太大了，上限 2 MB' });
      return;
    }
    console.error('[site-cover-upload]', err);
    this.response.sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

/** 移除卡片自定义封面。没有封面也回 ok（幂等）。 */
async handleSiteCoverDelete(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  await coverService.removeSiteCover(site.id);
  this.response.sendJson(res, 200, { ok: true });
}

/**
 * 取卡片自定义封面：公开接口，不要求登录（广场 / 创作者主页的卡片匿名可见）。
 * 平台自己的图片资源，是普通响应，**不套沙箱 CSP**（那是给用户页面的）。
 * no-cache + ETag：换图后卡片必须立刻更新，没换图的重复请求只花 304。
 */
async handleSiteCoverImage(req, res, [username, name]) {
  const site = await siteService.findSiteHeaderByUsername(username, name);
  if (!site || site.status !== 'active') {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个站点' });
    return;
  }

  const cover = await coverService.getSiteCover(site.id);
  if (!cover) {
    this.response.sendJson(res, 404, { ok: false, message: '这个站点还没有设置封面' });
    return;
  }

  const etag = this.coverEtag(cover);
  const baseHeaders = {
    'Cache-Control': 'no-cache',
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
  };

  if (this.response.ifNoneMatchHit(req, etag)) {
    res.writeHead(304, baseHeaders);
    res.end();
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'Content-Type': cover.mime,
    'Content-Length': cover.bytes.length,
  });
  res.end(cover.bytes);
}

/** 封面 ETag：换图后 updated_at 一定变，配合 size 足够区分；走 sha1 收敛成短串。 */
coverEtag(cover) {
  return `"${createHash('sha1').update(`${cover.updatedAt}#${cover.size}`).digest('hex')}"`;
}
}
