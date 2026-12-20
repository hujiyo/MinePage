// 必须放在所有其他 import 之前：ESM 按声明顺序求值，
// 这个模块负责把 .env 里的变量塞进 process.env，
// 后面的 config.js 才能读到。生产环境用 systemd 的 EnvironmentFile，没有 .env 也无妨。
import './lib/env.js';

import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  HOST,
  PORT,
  MAX_DRAFTS_PER_USER,
  MAX_HTML_BYTES,
  MAX_BODY_BYTES,
  MAX_FILE_BYTES,
  MAX_FILES_PER_SITE,
  MAX_SITE_TOTAL_BYTES,
  MAX_ZIP_BYTES,
  MAX_COVER_BYTES,
  MAX_EXPORT_BYTES,
  MAX_USER_TOTAL_BYTES,
  SESSION_COOKIE,
  SESSION_TTL_DAYS,
  COOKIE_SECURE,
  PASSWORD_MIN,
  SITE_TITLE_MAX,
  SITE_DESC_MAX,
  SITE_MESSAGE_MAX,
  BIO_MAX,
  COMMENT_MAX,
  MAX_COINS_PER_SITE,
  MYSQL_HOST,
  MYSQL_PORT,
  MYSQL_DATABASE,
  USER_SPACE_PREFIX,
  FAVORITE_RANK_LIMIT,
} from './lib/config.js';
import { checkName, checkUsername } from './lib/names.js';
import { absoluteUrlForSite, urlForSite, urlForView } from './lib/addressing.js';
import { closeDb, get } from './lib/db.js';
import { buildCookie, parseCookies, looksLikeEmail, verifyPassword } from './lib/auth.js';
import {
  authenticate,
  changePassword,
  countUsers,
  countUsersMatching,
  createSession,
  createUser,
  deleteAccount,
  deleteExpiredSessions,
  deleteOtherSessions,
  deleteSession,
  ensureAdminAccount,
  findSessionUser,
  findUserById,
  findUserByLogin,
  listUsers,
  publicUser,
  setBio,
  setUserStatus,
  setUsername,
  updateUserPassword,
} from './lib/users.js';
import { issueCode, consumeCode } from './lib/verification.js';
import { handleMcp } from './lib/mcp/server.js';
import { createMcpToken, listMcpTokens, revokeMcpToken } from './lib/mcp/tokens.js';
import {
  assertStorageBudget,
  countAllSites,
  countDraftsByOwner,
  countSiteFiles,
  countSites,
  createSite,
  createThread,
  deleteSite,
  ensureDefaultThread,
  findSiteByUsername,
  findSiteHeaderById,
  findSiteHeaderByUsername,
  findThread,
  getSiteFile,
  isValidSitePath,
  isValidSiteTag,
  listAllSites,
  listDraftSitesByOwner,
  listSiteFiles,
  listSitesByOwner,
  listThreads,
  openSiteDraft,
  publishDraft,
  publishDraftSite,
  publishSiteZip,
  removeSiteFile,
  setSiteStatus,
  siteTagLabel,
  updateSiteHtml,
  updateSiteMeta,
  updateThread,
  upsertSiteFile,
  userContentBytes,
  SITE_TAGS,
} from './lib/sites.js';
import { parseZip } from './lib/zip.js';
import { buildZip, withDirs } from './lib/zip-writer.js';
import {
  commitVersion,
  listVersions,
  markDirty,
  resolveVersion,
  restoreVersion,
} from './lib/agent/snapshot.js';
import {
  AGENT_TOOL_NAMES,
  AgentToolError,
  runAgentTool,
  toolCatalog,
  toolSchemas,
} from './lib/agent/tools.js';
import {
  MODES,
  allModels,
  adminModelList,
  canonicalMode,
  canonicalModelId,
  compactModelId,
  countThreadsUsingModel,
  defaultModelId,
  deleteModel,
  isModelReady,
  loadModels,
  modelApiKey,
  modelsLoaded,
  probeModel,
  publicModeList,
  publicModelList,
  resolveModel,
  seedModelsIfEmpty,
  setCompactModel,
  setDefaultModel,
  upsertModel,
} from './lib/agent/models.js';
import { canEncrypt, encryptSecret, maskSecret } from './lib/agent/crypto.js';
import { LlmError } from './lib/agent/errors.js';
import { runAgent } from './lib/agent/loop.js';
import { deleteThreadWithCheckpoints, deleteSiteCheckpoints } from './lib/agent/thread-lifecycle.js';
import { readThreadHistory, readSiteHistory } from './lib/agent/history.js';
import {
  clearThreadSummary,
  compactThread,
  getThreadSummary,
} from './lib/agent/compact.js';
import {
  MAX_ATTACHMENTS_PER_MESSAGE,
  MAX_ATTACHMENT_BYTES,
  attachmentUsage,
  getAttachment,
  listAttachmentMeta,
  loadAttachmentBytes,
  pruneAttachments,
  saveAttachment,
} from './lib/agent/attachments.js';
import { cancel as cancelRunningTask, register as registerRunningTask, unregister as unregisterRunningTask } from './lib/agent/running.js';
import {
  appendEvents,
  assertDailyQuota,
  cancelTask,
  createTask,
  failTask,
  findLiveTaskByThread,
  findTask,
  finishTask,
  listTasksByThread,
  loadEventsForTasks,
  loadTaskEvents,
  markRunning,
  pruneTasks,
  publicTask,
  reapStaleTasks,
  updatePartial,
  updateProgress,
} from './lib/agent/task.js';
import { getSiteCover, removeSiteCover, setSiteCover, siteHasCover } from './lib/covers.js';
import {
  createBanner,
  deleteBanner,
  findBannerById,
  listAllBanners,
  listPublicBanners,
  MAX_BANNERS,
  updateBanner,
} from './lib/banners.js';
import {
  addComment,
  countComments,
  countFavorites,
  countLikes,
  countUnread,
  countUnreadMessages,
  clearHistory,
  createFavoriteFolder,
  creatorPage,
  deleteComment,
  deleteFavoriteFolder,
  discoverSites,
  favoriteFolderExists,
  favoriteSite,
  favoriteSiteIds,
  FOLDER_NAME_MAX,
  followUser,
  getComment,
  favoriteRank,
  hasFavorited,
  hasLiked,
  incrementViews,
  isFollowing,
  likeSite,
  listComments,
  listConversations,
  listFavorites,
  listFavoriteFolders,
  listFollows,
  FOLLOW_LIST_LIMIT,
  listHistory,
  listMessagesWith,
  listNotifications,
  markConversationRead,
  markNotificationsSeen,
  moveFavorites,
  recordView,
  removeFavorites,
  removeHistory,
  renameFavoriteFolder,
  searchUsers,
  sendMessage,
  socialProfile,
  siteStats,
  unfavoriteSite,
  unfollowUser,
  unlikeSite,
  withViewerFlags,
} from './lib/social.js';
import {
  chargeCoins,
  claimDailyCoin,
  coinBalance,
  coinsReceived,
  listLedger,
  redeemQuotaSlot,
  siteQuota,
} from './lib/coins.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');

// 用户页面一律关进沙箱。
// 关键：绝不能带 allow-same-origin —— 带上之后页面里的脚本能自己解除沙箱，等于没做。
// 现在平台上有了登录 Cookie，这道墙不再是「保险」而是「必需品」。
const SANDBOX_CSP =
  'sandbox allow-scripts allow-forms allow-popups allow-downloads allow-top-navigation-by-user-activation';

// 迷你封面滚动代理：注入到带 ?mpcover=1 的入口页。
// 封面 iframe 是沙箱（opaque origin），父页面摸不到它的内部滚动，
// 只能 postMessage 让页面自己滚 —— 等价于真实浏览器窗口往下翻，
// 「100vh 全屏首屏」这类内容高度跟着视口走的站点也能正常预览下翻。
// mpPeekSpeed：匀速下翻（px/s，到底循环）；mpPeekStop：停下回顶；mpPeekTo：滚到指定位置。
// 一律 behavior:'instant'：模板常设 scroll-behavior:smooth，平滑滚动既拖慢步进又会卡在半路。
const MPEEK_PROXY =
  '<script>(function(){var s=0,sp=0,raf=0,last=0;' +
  'function tick(t){if(!sp)return;var dt=Math.min((t-last)/1000,0.1);last=t;' +
  'var max=document.documentElement.scrollHeight-window.innerHeight;' +
  'if(max<=0){raf=requestAnimationFrame(tick);return;}' +
  's+=sp*dt;if(s>=max)s=0;window.scrollTo({top:s,behavior:"instant"});raf=requestAnimationFrame(tick);}' +
  'window.addEventListener("message",function(e){var d=e.data||{};' +
  'if(d.mpPeekSpeed!=null){sp=d.mpPeekSpeed;last=performance.now();if(sp&&!raf)raf=requestAnimationFrame(tick);}' +
  'else if(d.mpPeekStop){sp=0;if(raf)cancelAnimationFrame(raf);raf=0;window.scrollTo({top:0,behavior:"instant"});}' +
  'else if(d.mpPeekTo!=null){window.scrollTo({top:d.mpPeekTo,behavior:"instant"});}});' +
  'if(window.parent!==window)parent.postMessage({mpReady:1},"*");})();</script>';

// 把代理脚本插到最后一个 </body> 前，找不到就追加到末尾；Buffer 进 Buffer 出，string 进 string 出
function injectPeekProxy(html) {
  const s = html.toString('utf8');
  const i = s.toLowerCase().lastIndexOf('</body');
  const out = i === -1 ? s + MPEEK_PROXY : s.slice(0, i) + MPEEK_PROXY + s.slice(i);
  return Buffer.isBuffer(html) ? Buffer.from(out, 'utf8') : out;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
};

// ---------------------------------------------------------------- 基础工具

function originOf(req) {
  return `http://${req.headers.host ?? `${HOST}:${PORT}`}`;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/** 单页 HTML 超限的提示：上限从 MAX_HTML_BYTES 现算，不写死数字（曾经两个入口各写一个数）。 */
function htmlTooBigMessage() {
  return `文件太大了，单个 HTML 上限 ${Math.round(MAX_HTML_BYTES / 1024 / 1024)} MB`;
}

function sendHtml(res, status, html, extraHeaders = {}) {
  const body = Buffer.from(html, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': body.length,
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

function sendRedirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

/**
 * 未登录访问需要登录的页面时的统一出口：带上 ?next= 让登录后能回到原处。
 * 只回写 pathname + search（不带 origin），登录页那边也会校验必须是站内相对地址，
 * 所以不存在开放重定向。
 */
function sendLoginRedirect(req, res) {
  let target = '/';
  try {
    const u = new URL(req.url, 'http://internal');
    target = u.pathname + u.search;
  } catch { /* URL 解析不了就回首页 */ }
  sendRedirect(res, '/login?next=' + encodeURIComponent(target));
}

// ---------------------------------------------------------------- 响应压缩（gzip）

// 可压缩的文本类扩展名；图片/字体/视频已是二进制，压了更慢，不列。
const GZIP_EXTS = new Set([
  '.html', '.htm', '.css', '.js', '.mjs', '.json', '.svg', '.xml', '.txt', '.map', '.webmanifest',
]);
const GZIP_MIN_BYTES = 512; // 太小的响应不值得压（省不下多少还费 CPU）

/** 请求头里是否声明接受 gzip。 */
function acceptsGzip(req) {
  return /\bgzip\b/i.test(String(req.headers['accept-encoding'] ?? ''));
}

/**
 * 按需 gzip：客户端不接、非文本类型、体积太小三种情况都原样返回。
 * 返回 { body, gzip }，调用方据此决定要不要写 Content-Encoding 与 Vary。
 * 关键点：压缩做在应用里，本地/生产同一份代码都生效，不再依赖 nginx 的 gzip 配置。
 */
function maybeGzip(req, input, ext) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  if (!GZIP_EXTS.has(ext) || buf.length < GZIP_MIN_BYTES || !acceptsGzip(req)) {
    return { body: buf, gzip: false };
  }
  return { body: zlib.gzipSync(buf), gzip: true };
}

/** 按 gzip 结果补头并下发一条响应（Content-Length 用压缩后的真实长度）。 */
function sendWithGzip(req, res, status, headers, input, ext) {
  const { body, gzip } = maybeGzip(req, input, ext);
  res.writeHead(status, {
    ...headers,
    ...(gzip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}),
    'Content-Length': body.length,
  });
  res.end(body);
}

async function sendPage(res, filename, status = 200) {
  try {
    const html = await fs.readFile(path.join(PUBLIC_DIR, filename), 'utf8');
    sendHtml(res, status, html, { 'Cache-Control': 'no-store' });
  } catch {
    sendHtml(res, 500, messagePage('页面文件缺失', '服务器上找不到这个页面。'));
  }
}

function setSessionCookie(res, token, maxAge) {
  res.setHeader(
    'Set-Cookie',
    buildCookie(SESSION_COOKIE, token, { maxAge, secure: COOKIE_SECURE }),
  );
}

function sessionToken(req) {
  return parseCookies(req.headers.cookie)[SESSION_COOKIE] ?? null;
}

/** 取当前登录用户。封禁中的账号按未登录处理。 */
async function currentUser(req) {
  const row = await findSessionUser(sessionToken(req));
  if (!row) return null;
  if (row.status !== 'active') return null;
  return publicUser(row);
}

/** 当前请求者是不是这个站的作者（草稿可见性判断用）。 */
async function isSiteOwner(req, site) {
  const user = await currentUser(req);
  return Boolean(user) && (site.owner_id === user.id || user.isAdmin);
}

function readJsonBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        settled = true;
        reject(Object.assign(new Error('内容太大了'), { code: 'TOO_LARGE' }));
        // 把剩下的请求体读完再丢掉，别在这里 destroy：
        // 掐掉连接会让客户端看到 ECONNRESET，而不是我们想回的 413「文件太大」。
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('请求格式不对'), { code: 'BAD_JSON' }));
      }
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function readRawBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        settled = true;
        reject(Object.assign(new Error('内容太大了'), { code: 'TOO_LARGE' }));
        // 同上：读干丢弃，保证调用方能把这声 413 送出去
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

/** 读取并解析 JSON 请求体，出错时已经替你回了响应并返回 null。 */
async function readBody(req, res) {
  try {
    return await readJsonBody(req);
  } catch (err) {
    sendJson(res, err.code === 'TOO_LARGE' ? 413 : 400, { ok: false, message: err.message });
    return null;
  }
}

/** 读取原始字节流请求体（文件夹上传用），出错时已经替你回了响应并返回 null。 */
async function readFileBody(req, res, limit) {
  try {
    return await readRawBody(req, limit);
  } catch (err) {
    sendJson(res, err.code === 'TOO_LARGE' ? 413 : 400, { ok: false, message: err.message });
    return null;
  }
}

async function requireLogin(req, res) {
  const user = await currentUser(req);
  if (!user) {
    sendJson(res, 401, { ok: false, message: '请先登录' });
    return null;
  }
  return user;
}

async function requireAdmin(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return null;
  if (!user.isAdmin) {
    sendJson(res, 403, { ok: false, message: '需要管理员权限' });
    return null;
  }
  return user;
}

// ---------------------------------------------------------------- 页面路由

/** 社区首页（发现流）。 */
async function handleRoot(req, res) {
  await sendPage(res, 'discover.html');
}

/** 老投稿页：投稿已并入「创作」页的「投稿」标签，这里只做跳转。 */
async function handleUploadPage(req, res) {
  sendRedirect(res, '/sites?tab=upload');
}

async function handleLoginPage(req, res) {
  if (await currentUser(req)) {
    sendRedirect(res, '/');
    return;
  }
  await sendPage(res, 'login.html');
}

async function handleAdminPage(req, res) {
  const user = await currentUser(req);
  if (!user) {
    sendLoginRedirect(req, res);
    return;
  }
  if (!user.isAdmin) {
    sendHtml(res, 403, messagePage('没有权限', '这个页面只有管理员能看。'));
    return;
  }
  await sendPage(res, 'admin.html');
}

async function handleSettingsPage(req, res) {
  if (!(await currentUser(req))) {
    sendLoginRedirect(req, res);
    return;
  }
  await sendPage(res, 'settings.html');
}

async function handleForgotPage(req, res) {
  if (await currentUser(req)) {
    sendRedirect(res, '/');
    return;
  }
  await sendPage(res, 'forgot.html');
}

async function handleAccountPage(req, res) {
  if (!(await currentUser(req))) {
    sendLoginRedirect(req, res);
    return;
  }
  await sendPage(res, 'account.html');
}

/** 页面管理页：站点列表 / 访问 / 编辑 / 删除。 */
async function handleSitesPage(req, res) {
  if (!(await currentUser(req))) {
    sendLoginRedirect(req, res);
    return;
  }
  await sendPage(res, 'sites.html');
}

/** 新建网页：空态对话栏（图 4），agent 开始编码后跳到工作区。 */
async function handleStudioNewPage(req, res) {
  if (!(await currentUser(req))) {
    sendLoginRedirect(req, res);
    return;
  }
  await sendPage(res, 'studio-new.html');
}

/** 工作区（图 3）：左边对话栏，右边预览 / 代码。 */
async function handleWorkspacePage(req, res) {
  if (!(await currentUser(req))) {
    sendLoginRedirect(req, res);
    return;
  }
  await sendPage(res, 'workspace.html');
}

/** 站点管理编辑页（单页编辑 / 多页文件管理，也是未来智能体辅助编辑的挂载点）。 */
async function handleSiteEditPage(req, res) {
  if (!(await currentUser(req))) {
    sendLoginRedirect(req, res);
    return;
  }
  await sendPage(res, 'site.html');
}

async function handleAsset(req, res, [file]) {
  // 只放行单层文件名，杜绝 ../ 之类的穿越
  if (!/^[a-zA-Z0-9._-]+$/.test(file) || file.includes('..')) {
    sendHtml(res, 404, messagePage('404', '找不到这个文件。'));
    return;
  }

  try {
    const data = await fs.readFile(path.join(PUBLIC_DIR, file));
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch {
    sendHtml(res, 404, messagePage('404', '找不到这个文件。'));
  }
}

// ---------------------------------------------------------------- 账号接口

async function handleMe(req, res) {
  const user = await currentUser(req);
  // 登录用户附带未读通知数 / 未读私信数，导航条不用额外请求。
  // 每日首次访问的赠币也在这里发：热路径上当天已领过就只有一次只读查询。
  const daily = user ? await claimDailyCoin(user.id) : null;
  sendJson(res, 200, {
    ok: true,
    user: user ? { ...user, coins: daily.balance } : null,
    unread: user ? await countUnread(user.id) : 0,
    unreadMessages: user ? await countUnreadMessages(user.id) : 0,
  });
}

async function handleLogin(req, res) {
  const body = await readBody(req, res);
  if (!body) return;

  const user = await authenticate(String(body.login ?? '').trim(), String(body.password ?? ''));

  if (!user) {
    sendJson(res, 401, { ok: false, message: '账号或密码不对' });
    return;
  }
  if (user.status !== 'active') {
    sendJson(res, 403, { ok: false, message: '这个账号已被封禁' });
    return;
  }

  const token = await createSession(user.id);
  setSessionCookie(res, token, SESSION_TTL_DAYS * 86400);

  sendJson(res, 200, { ok: true, user: publicUser(user) });
}

async function handleLogout(req, res) {
  await deleteSession(sessionToken(req));
  setSessionCookie(res, '', 0);
  sendJson(res, 200, { ok: true });
}

// ---------------------------------------------------------------- 验证码与密码

const CODE_PATTERN = /^\d{6}$/;

/**
 * 发验证码。purpose:
 *   register — 注册新邮箱，邮箱不能已被注册
 *   reset    — 找回密码，邮箱不存在时静默不发（回复统一，防探测）
 *   change   — 已登录用户给自己绑定的邮箱发
 */
async function handleSendCode(req, res) {
  const body = await readBody(req, res);
  if (!body) return;

  const purpose = String(body.purpose ?? '');

  if (purpose === 'register' || purpose === 'reset') {
    const email = String(body.email ?? '').trim().toLowerCase();
    if (!looksLikeEmail(email)) {
      sendJson(res, 400, { ok: false, message: '邮箱格式不对' });
      return;
    }

    if (purpose === 'register') {
      if (await findUserByLogin(email)) {
        sendJson(res, 409, { ok: false, message: '这个邮箱已经注册过了' });
        return;
      }
      const result = await issueCode(email, purpose);
      if (!result.ok) {
        sendJson(res, 429, { ok: false, message: result.message });
        return;
      }
      sendJson(res, 200, { ok: true, dev: result.dev });
      return;
    }

    // reset：不管邮箱存不存在，回复都一样，避免被人拿来探测哪些邮箱注册过
    const user = await findUserByLogin(email);
    if (user) await issueCode(email, purpose);
    sendJson(res, 200, { ok: true });
    return;
  }

  if (purpose === 'change') {
    const user = await requireLogin(req, res);
    if (!user) return;

    const result = await issueCode(user.email, purpose);
    if (!result.ok) {
      sendJson(res, 429, { ok: false, message: result.message });
      return;
    }
    sendJson(res, 200, { ok: true, dev: result.dev });
    return;
  }

  sendJson(res, 400, { ok: false, message: '未知的验证码用途' });
}

/** 注册：现在必须带邮箱验证码。 */
async function handleRegister(req, res) {
  const body = await readBody(req, res);
  if (!body) return;

  const email = String(body.email ?? '').trim().toLowerCase();
  const password = String(body.password ?? '');
  const code = String(body.code ?? '').trim();

  if (!looksLikeEmail(email)) {
    sendJson(res, 400, { ok: false, message: '邮箱格式不对' });
    return;
  }
  // 用户名就是 /qwq/<用户名>/ 这段路径，注册时必须定下来
  const checkedUsername = checkUsername(body.username);
  if (!checkedUsername.ok) {
    sendJson(res, 400, { ok: false, message: checkedUsername.reason });
    return;
  }
  if (password.length < PASSWORD_MIN) {
    sendJson(res, 400, { ok: false, message: `密码至少 ${PASSWORD_MIN} 位` });
    return;
  }
  if (!CODE_PATTERN.test(code)) {
    sendJson(res, 400, { ok: false, message: '请输入 6 位邮箱验证码' });
    return;
  }
  if (await findUserByLogin(email)) {
    sendJson(res, 409, { ok: false, message: '这个邮箱已经注册过了' });
    return;
  }
  if (await findUserByLogin(checkedUsername.name)) {
    sendJson(res, 409, { ok: false, message: '这个用户名已经被使用了' });
    return;
  }

  const verified = await consumeCode(email, 'register', code);
  if (!verified.ok) {
    sendJson(res, 400, { ok: false, message: verified.message });
    return;
  }

  let user;
  try {
    user = await createUser({ email, username: checkedUsername.name, password });
  } catch (err) {
    if (err.code === 'NAME_TAKEN' || err.code === 'BAD_NAME') {
      sendJson(res, 409, { ok: false, message: err.message });
      return;
    }
    throw err;
  }
  const token = await createSession(user.id);
  setSessionCookie(res, token, SESSION_TTL_DAYS * 86400);

  sendJson(res, 201, { ok: true, user: publicUser(user) });
}

/** 找回密码第一步：要验证码。邮箱不存在时不报错，防探测。 */
async function handleForgotPassword(req, res) {
  const body = await readBody(req, res);
  if (!body) return;

  const email = String(body.email ?? '').trim().toLowerCase();
  if (!looksLikeEmail(email)) {
    sendJson(res, 400, { ok: false, message: '邮箱格式不对' });
    return;
  }

  if (await findUserByLogin(email)) {
    await issueCode(email, 'reset');
  }

  sendJson(res, 200, { ok: true });
}

/** 找回密码第二步：验证码 + 新密码。成功后该用户所有旧会话全部失效。 */
async function handleResetPassword(req, res) {
  const body = await readBody(req, res);
  if (!body) return;

  const email = String(body.email ?? '').trim().toLowerCase();
  const code = String(body.code ?? '').trim();
  const password = String(body.password ?? '');

  if (!looksLikeEmail(email) || !CODE_PATTERN.test(code)) {
    sendJson(res, 400, { ok: false, message: '邮箱或验证码不对' });
    return;
  }
  if (password.length < PASSWORD_MIN) {
    sendJson(res, 400, { ok: false, message: `密码至少 ${PASSWORD_MIN} 位` });
    return;
  }

  const user = await findUserByLogin(email);
  if (!user) {
    sendJson(res, 400, { ok: false, message: '验证码不对或已过期' });
    return;
  }

  const verified = await consumeCode(email, 'reset', code);
  if (!verified.ok) {
    sendJson(res, 400, { ok: false, message: verified.message });
    return;
  }

  await updateUserPassword(user.id, password);
  await deleteOtherSessions(user.id);
  sendJson(res, 200, { ok: true });
}

/**
 * 登录用户改密码（设置页）：当前密码 + 邮箱验证码 + 新密码。
 * 成功后踢掉其他设备的会话，保留当前这一个。
 */
async function handleChangePassword(req, res) {
  const session = await currentUser(req);
  if (!session) {
    sendJson(res, 401, { ok: false, message: '请先登录' });
    return;
  }

  const body = await readBody(req, res);
  if (!body) return;

  const currentPassword = String(body.currentPassword ?? '');
  const code = String(body.code ?? '').trim();
  const newPassword = String(body.newPassword ?? '');

  if (newPassword.length < PASSWORD_MIN) {
    sendJson(res, 400, { ok: false, message: `新密码至少 ${PASSWORD_MIN} 位` });
    return;
  }
  if (newPassword === currentPassword) {
    sendJson(res, 400, { ok: false, message: '新密码不能和当前密码一样' });
    return;
  }

  const row = await findUserById(session.id);
  if (!row || !verifyPassword(currentPassword, row.password_hash)) {
    sendJson(res, 400, { ok: false, message: '当前密码不对' });
    return;
  }

  if (!CODE_PATTERN.test(code)) {
    sendJson(res, 400, { ok: false, message: '请输入 6 位邮箱验证码' });
    return;
  }
  const verified = await consumeCode(row.email, 'change', code);
  if (!verified.ok) {
    sendJson(res, 400, { ok: false, message: verified.message });
    return;
  }

  await updateUserPassword(row.id, newPassword);
  await deleteOtherSessions(row.id, sessionToken(req));
  sendJson(res, 200, { ok: true });
}

// ---------------------------------------------------------------- 账号自助设置接口

async function handleAccountUsername(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const body = await readBody(req, res);
  if (!body) return;

  try {
    const username = await setUsername(user.id, body.username);
    sendJson(res, 200, { ok: true, username });
  } catch (err) {
    if (err.code === 'BAD_NAME') {
      sendJson(res, 400, { ok: false, message: err.message });
      return;
    }
    if (err.code === 'NAME_TAKEN') {
      sendJson(res, 409, { ok: false, message: err.message });
      return;
    }
    throw err;
  }
}

async function handleAccountPassword(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const body = await readBody(req, res);
  if (!body) return;

  try {
    await changePassword(user.id, body.currentPassword, body.newPassword);
    sendJson(res, 200, { ok: true });
  } catch (err) {
    if (err.code === 'WRONG_PASSWORD' || err.code === 'PASSWORD_TOO_SHORT') {
      sendJson(res, 400, { ok: false, message: err.message });
      return;
    }
    throw err;
  }
}

/** 保存个人简介（个人中心的「想说的话」）。 */
async function handleAccountBio(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const body = await readBody(req, res);
  if (!body) return;

  try {
    const bio = await setBio(user.id, body.bio ?? null);
    sendJson(res, 200, { ok: true, bio });
  } catch (err) {
    if (err.code === 'BIO_TOO_LONG') {
      sendJson(res, 400, { ok: false, message: err.message });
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
async function handleAccountDelete(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const body = await readBody(req, res);
  if (!body) return;

  const row = await findUserById(user.id);
  if (!row || !verifyPassword(String(body.password ?? ''), row.password_hash)) {
    sendJson(res, 400, { ok: false, message: '密码不对' });
    return;
  }
  if (row.is_admin === 1) {
    sendJson(res, 400, { ok: false, message: '管理员账号不能自助注销' });
    return;
  }

  await deleteAccount(user.id);
  setSessionCookie(res, '', 0);
  sendJson(res, 200, { ok: true });
}

// ---------------------------------------------------------------- 站点接口

async function handleMySites(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const [sites, drafts, usedBytes] = await Promise.all([
    listSitesByOwner(user.id),
    listDraftSitesByOwner(user.id),
    userContentBytes(user.id),
  ]);
  const toClient = (s) => ({
    id: s.id,
    name: s.name,
    url: urlForSite(user.username, s.name),
    viewUrl: urlForView(user.username, s.name),
    title: s.title,
    description: s.description,
    tag: s.tag,
    tagLabel: siteTagLabel(s.tag),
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

  sendJson(res, 200, {
    ok: true,
    username: user.username,
    prefix: USER_SPACE_PREFIX,
    // 配额不是常量：硬币兑换会加名额，页面上的「已用 x / y」要跟着变
    quota: await siteQuota(user.id),
    coins: await coinBalance(user.id),
    // sites 仍然只装正式站（对外列表、后台、个人主页都靠它，草稿不在其中）；
    // 草稿单独走 drafts，创作页的草稿卡片用它
    sites: mapped,
    drafts: drafts.map(toClient),
    published: mapped.length,
    maxDrafts: MAX_DRAFTS_PER_USER,
    draftCount: drafts.length,
    // 上传上限随接口下发：前端不再各写一份数字，文案和真正生效的闸永远对得上
    limits: { ...uploadLimits(), storageUsedBytes: usedBytes },
    // 投稿页（站点还不存在）也要能选内容标签，所以词表跟着「我的站点」一起给
    tags: SITE_TAGS,
  });
}

async function handleUpload(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const body = await readBody(req, res);
  if (!body) return;

  const checked = checkName(body.name);
  if (!checked.ok) {
    sendJson(res, 400, { ok: false, message: checked.reason });
    return;
  }

  const html = body.html;
  if (typeof html !== 'string' || html.trim() === '') {
    sendJson(res, 400, { ok: false, message: '没有拿到文件内容' });
    return;
  }
  if (Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) {
    sendJson(res, 413, { ok: false, message: htmlTooBigMessage() });
    return;
  }

  try {
    const site = await createSite({ name: checked.name, html, ownerId: user.id });
    sendJson(res, 201, {
      ok: true,
      name: site.name,
      size: site.size,
      url: absoluteUrlForSite(originOf(req), user.username, site.name),
    });
  } catch (err) {
    if (err.code === 'NAME_TAKEN' || err.code === 'QUOTA_EXCEEDED' || err.code === 'STORAGE_EXCEEDED') {
      const status = { NAME_TAKEN: 409, QUOTA_EXCEEDED: 429, STORAGE_EXCEEDED: 413 }[err.code];
      sendJson(res, status, { ok: false, message: err.message });
      return;
    }
    console.error('[upload]', err);
    sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

// ---------------------------------------------------------------- 站点多文件接口

/** 上传/覆盖站点里的一个文件。站点不存在时自动创建（入口页待补 index.html）。 */
async function handleSiteFileUpload(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const checked = checkName(name);
  if (!checked.ok) {
    sendJson(res, 400, { ok: false, message: checked.reason });
    return;
  }

  const filePath = new URL(req.url, 'http://internal').searchParams.get('path');
  if (!filePath) {
    sendJson(res, 400, { ok: false, message: '缺少 ?path= 参数' });
    return;
  }
  if (!isValidSitePath(filePath)) {
    sendJson(res, 400, { ok: false, message: '文件路径不合法' });
    return;
  }

  let site = await findSiteHeaderByUsername(username, checked.name);
  if (!site) {
    // 建站只能建在自己名下：路径里的用户名必须就是自己，
    // 否则站点会建到自己的 id 上、地址却挂在别人名下
    if (username !== user.username) {
      sendJson(res, 403, { ok: false, message: '只能往自己的用户名下建站点' });
      return;
    }
    try {
      await createSite({ name: checked.name, html: '', ownerId: user.id });
      site = await findSiteHeaderByUsername(username, checked.name);
    } catch (err) {
      if (err.code === 'NAME_TAKEN' || err.code === 'QUOTA_EXCEEDED' || err.code === 'STORAGE_EXCEEDED') {
        const status = { NAME_TAKEN: 409, QUOTA_EXCEEDED: 429, STORAGE_EXCEEDED: 413 }[err.code];
        sendJson(res, status, { ok: false, message: err.message });
        return;
      }
      console.error('[site-file-upload]', err);
      sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
      return;
    }
  }
  if (site.owner_id !== user.id && !user.isAdmin) {
    sendJson(res, 403, { ok: false, message: '只能操作自己的站点' });
    return;
  }

  const content = await readFileBody(req, res, MAX_FILE_BYTES);
  if (!content) return;
  if (content.length === 0) {
    sendJson(res, 400, { ok: false, message: '文件内容是空的' });
    return;
  }

  const isNew = await getSiteFile(site.id, filePath) === null;
  if (isNew && await countSiteFiles(site.id) >= MAX_FILES_PER_SITE) {
    sendJson(res, 409, { ok: false, message: `站点文件太多啦，上限 ${MAX_FILES_PER_SITE} 个` });
    return;
  }
  // 单站 / 每人总容量：覆盖同名文件时把旧体积扣掉只算增量
  try {
    await assertStorageBudget({ get }, {
      ownerId: user.id, siteId: site.id, replacePath: filePath, incomingBytes: content.length,
    });
  } catch (err) {
    if (err.code === 'STORAGE_EXCEEDED') {
      sendJson(res, 413, { ok: false, message: err.message });
      return;
    }
    throw err;
  }

  // 手动保存也记一个版本。
  //
  // 语义变了（2026-11）：现在快照存的是「改完之后的状态点」，
  // 所以必须**先写文件再记版本**，否则记下来的还是旧内容。
  const saved = await upsertSiteFile(site.id, filePath, content);

  // 版本记录失败不影响保存本身（保存是主操作，版本是附加保障）
  const ver = await commitVersion({
    siteId: site.id,
    label: `手动编辑 ${filePath}`,
  }).catch(() => null);

  sendJson(res, isNew ? 201 : 200, {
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
async function handleSiteDraft(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const checked = checkName(name);
  if (!checked.ok) {
    sendJson(res, 400, { ok: false, message: checked.reason });
    return;
  }
  if (username !== user.username) {
    sendJson(res, 403, { ok: false, message: '只能往自己的用户名下建站点' });
    return;
  }

  try {
    const draft = await openSiteDraft({ name: checked.name, ownerId: user.id });
    sendJson(res, draft.resumed ? 200 : 201, { ok: true, resumed: draft.resumed });
  } catch (err) {
    if (err.code === 'NAME_TAKEN') {
      sendJson(res, 409, { ok: false, message: err.message });
      return;
    }
    if (err.code === 'QUOTA_EXCEEDED') {
      sendJson(res, 429, { ok: false, message: err.message });
      return;
    }
    console.error('[site-draft]', err);
    sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

/**
 * POST /api/sites/:用户名/:站名/publish：把草稿一次性切成上线状态。
 * 校验入口 HTML 存在、文件数非零后在一个事务里翻转 status，失败则草稿保持原样（可续传）。
 */
async function handleSitePublish(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const checked = checkName(name);
  if (!checked.ok) {
    sendJson(res, 400, { ok: false, message: checked.reason });
    return;
  }
  if (username !== user.username) {
    sendJson(res, 403, { ok: false, message: '只能操作自己的站点' });
    return;
  }

  try {
    const result = await publishDraftSite({ name: checked.name, ownerId: user.id });
    sendJson(res, 200, { ok: true, files: result.files ?? 0, already: Boolean(result.already) });
  } catch (err) {
    const status = { NOT_FOUND: 404, NO_FILES: 400, NO_ENTRY: 400, BAD_STATUS: 409 }[err.code];
    if (status) {
      sendJson(res, status, { ok: false, message: err.message });
      return;
    }
    console.error('[site-publish]', err);
    sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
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
async function handleSitePublishDispatch(req, res, params) {
  const type = String(req.headers['content-type'] ?? '');
  const hasJsonBody = type.includes('application/json');
  if (hasJsonBody) return handleSitePublishDraft(req, res, params);
  return handleSitePublish(req, res, params);
}

/**
 * POST /api/sites/:用户名/:站名/zip：zip 直传整包发布（Netlify Drop 式交互）。
 * body 是 zip 字节流（≤ MAX_ZIP_BYTES），服务端零依赖解压后逐个入库：
 * 路径过滤（非法/垃圾/隐藏文件）→ 文件数与总容量校验 → upsert。
 * 跳过的条目在响应里列出前 20 条，方便前端提示「这些没进来」。
 */
async function handleSiteZipUpload(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const checked = checkName(name);
  if (!checked.ok) {
    sendJson(res, 400, { ok: false, message: checked.reason });
    return;
  }

  const zipBuf = await readFileBody(req, res, MAX_ZIP_BYTES);
  if (!zipBuf) return;

  const site = await findSiteHeaderByUsername(username, checked.name);
  if (site && (site.owner_id !== user.id || username !== user.username) && !user.isAdmin) {
    sendJson(res, 403, { ok: false, message: '只能操作自己的站点' });
    return;
  }
  // 建站只能建在自己名下：路径里的用户名必须就是自己
  if (!site && username !== user.username) {
    sendJson(res, 403, { ok: false, message: '只能往自己的用户名下建站点' });
    return;
  }

  let parsed;
  try {
    parsed = parseZip(zipBuf, {
      maxEntries: MAX_FILES_PER_SITE,
      maxEntryBytes: MAX_FILE_BYTES,
      maxTotalBytes: MAX_SITE_TOTAL_BYTES,
    });
  } catch (err) {
    sendJson(res, 400, { ok: false, message: 'zip 解不开：' + err.message });
    return;
  }

  try {
    const { saved, skipped, totalBytes } = await publishSiteZip({
      name: checked.name,
      ownerId: user.id,
      isAdmin: user.isAdmin,
      entries: parsed.entries,
      skipped: parsed.skipped,
    });
    sendJson(res, 201, {
      ok: true,
      saved,
      skipped: skipped.length,
      skipList: skipped.slice(0, 20),
      totalBytes,
    });
  } catch (err) {
    if (err.code === 'NO_FILES' || err.code === 'STORAGE_EXCEEDED') {
      sendJson(res, 400, {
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
      sendJson(res, status, { ok: false, message: err.message });
      return;
    }
    console.error('[site-zip-upload]', err);
    sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

/** 列出站点里的全部文件（不含内容）。站点的主人或管理员可看。 */
async function handleSiteFilesList(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await findSiteHeaderByUsername(username, name);
  if (!site) {
    sendJson(res, 404, { ok: false, message: '没有这个站点' });
    return;
  }
  if (site.owner_id !== user.id && !user.isAdmin) {
    sendJson(res, 403, { ok: false, message: '只能查看自己的站点' });
    return;
  }

  sendJson(res, 200, {
    ok: true,
    total: await countSiteFiles(site.id),
    files: await listSiteFiles(site.id),
  });
}

// ---------------------------------------------------------------- 站点管理接口（个人中心 / 编辑页用）

/** 取一个站点（含 html），归属或管理员才放行；失败时已回响应并返回 null。 */
async function ownSiteOrRespond(req, res, user, username, name) {
  const site = await findSiteByUsername(username, name);
  if (!site) {
    sendJson(res, 404, { ok: false, message: '没有这个站点' });
    return null;
  }
  if (site.owner_id !== user.id && !user.isAdmin) {
    sendJson(res, 403, { ok: false, message: '只能操作自己的站点' });
    return null;
  }
  return site;
}

/** 当前生效的上传上限，接口统一下发（投稿页 / 编辑页 / 校验文案共用）。 */
function uploadLimits() {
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
async function handleSiteDetail(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  const fileCount = await countSiteFiles(site.id);
  sendJson(res, 200, {
    ok: true,
    site: {
      id: site.id,
      name: site.name,
      url: urlForSite(user.username, site.name),
      viewUrl: urlForView(user.username, site.name),
      status: site.status,
      kind: fileCount > 0 ? 'multi' : 'single',
      fileCount,
      size: site.size,
      html: site.html,
      title: site.title,
      description: site.description,
      tag: site.tag,
      tagLabel: siteTagLabel(site.tag),
      hasCover: await siteHasCover(site.id),
      createdAt: site.created_at,
      updatedAt: site.updated_at,
    },
    tags: SITE_TAGS,
    // 编辑页的「单文件 ≤ x MB」和上传前预检都从这里读，别在前端再写一份数字
    limits: uploadLimits(),
  });
}

/** 保存站点元信息（标题 / 简介 / 内容标签，编辑页「站点设置」用）。 */
async function handleSiteSaveMeta(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  const body = await readBody(req, res);
  if (!body) return;

  const title = String(body.title ?? '').trim();
  const description = String(body.description ?? '').trim();
  const tag = String(body.tag ?? '').trim();

  if (title.length > SITE_TITLE_MAX) {
    sendJson(res, 400, { ok: false, message: `站点标题最多 ${SITE_TITLE_MAX} 字` });
    return;
  }
  if (description.length > SITE_DESC_MAX) {
    sendJson(res, 400, { ok: false, message: `站点简介最多 ${SITE_DESC_MAX} 字` });
    return;
  }
  if (!isValidSiteTag(tag)) {
    sendJson(res, 400, { ok: false, message: '内容标签不对' });
    return;
  }

  await updateSiteMeta(site.id, { title, description, tag });
  sendJson(res, 200, { ok: true, title, description, tag, tagLabel: siteTagLabel(tag) });
}

/** 保存单页站的 HTML（编辑页的「保存」按钮）。 */
async function handleSiteSaveHtml(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  if (await countSiteFiles(site.id) > 0) {
    sendJson(res, 400, {
      ok: false,
      message: '这是多页站点，请到下方文件列表里编辑单个文件',
    });
    return;
  }

  const body = await readBody(req, res);
  if (!body) return;

  const html = String(body.html ?? '');
  if (html.trim() === '') {
    sendJson(res, 400, { ok: false, message: '内容是空的' });
    return;
  }
  if (Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) {
    sendJson(res, 413, { ok: false, message: htmlTooBigMessage() });
    return;
  }

  try {
    const size = await updateSiteHtml(site.id, html, site.owner_id);
    sendJson(res, 200, { ok: true, size });
  } catch (err) {
    if (err.code === 'STORAGE_EXCEEDED') {
      sendJson(res, 413, { ok: false, message: err.message });
      return;
    }
    throw err;
  }
}

/** 删除整个站点（site_files 由外键级联清掉）。 */
async function handleSiteDelete(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  // 删站是级联的（site → agent_threads 有外键），但 checkpoint 表没有外键，
  // 所以先把会话列表查出来，删站后一个个清检查点。
  const threads = await listThreads(site.id).catch(() => []);
  await deleteSite(site.id);
  await deleteSiteCheckpoints(site.id, threads).catch(() => {});

  sendJson(res, 200, { ok: true });
}

/** 取一个站点文件的内容（文本文件才能在编辑页里编辑）。 */
async function handleSiteFileContent(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  const filePath = new URL(req.url, 'http://internal').searchParams.get('path');
  if (!filePath || !isValidSitePath(filePath)) {
    sendJson(res, 400, { ok: false, message: '文件路径不合法' });
    return;
  }

  const content = await getSiteFile(site.id, filePath);
  if (!content) {
    sendJson(res, 404, { ok: false, message: '站点里没有这个文件' });
    return;
  }

  // 能无损转回 UTF-8 就当文本，否则标记 binary（前端只读、不允许编辑）
  const text = content.toString('utf8');
  const binary = content.includes(0) || !Buffer.from(text, 'utf8').equals(content);

  sendJson(res, 200, {
    ok: true,
    path: filePath,
    size: content.length,
    binary,
    content: binary ? content.toString('base64') : text,
  });
}

/** 删除站点里的一个文件。 */
async function handleSiteFileDelete(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  const filePath = new URL(req.url, 'http://internal').searchParams.get('path');
  if (!filePath || !isValidSitePath(filePath)) {
    sendJson(res, 400, { ok: false, message: '文件路径不合法' });
    return;
  }

  // 手动删除也记一个版本（先删再记，记的是删完的状态）
  const changes = await removeSiteFile(site.id, filePath);
  if (changes === 0) {
    sendJson(res, 404, { ok: false, message: '站点里没有这个文件' });
    return;
  }

  await commitVersion({ siteId: site.id, label: `手动删除 ${filePath}` }).catch(() => {});

  sendJson(res, 200, { ok: true });
}

// ---------------------------------------------------------------- 创作工作区（草稿 / 对话）

/** 新建草稿时给一个能直接预览的占位页，省得工作区一打开就是 404。 */
const STARTER_HTML = `<!DOCTYPE html>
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

/**
 * POST /api/studio/drafts：建一张草稿站（status='draft'，不占站点配额）。
 * body {name?}：带了就用它当站名，没带就按时间戳生成一个。
 * 草稿统一走多文件模式，先落一个 index.html，预览 / 代码都有东西可看。
 */
async function handleStudioDraftCreate(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const body = await readBody(req, res);
  if (!body) return;

  const wanted = body.name === undefined || body.name === null
    ? ''
    : String(body.name).trim().toLowerCase();

  const name = wanted || `page-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const checked = checkName(name);
  if (!checked.ok) {
    sendJson(res, 400, { ok: false, message: checked.reason });
    return;
  }

  try {
    const site = await createSite({
      name: checked.name,
      html: '',
      ownerId: user.id,
      status: 'draft',
    });
    await upsertSiteFile(site.id, 'index.html', Buffer.from(STARTER_HTML, 'utf8'));
    sendJson(res, 201, {
      ok: true,
      site: { id: site.id, name: site.name, status: site.status, url: urlForSite(user.username, site.name) },
      drafts: await countDraftsByOwner(user.id),
      maxDrafts: MAX_DRAFTS_PER_USER,
    });
  } catch (err) {
    if (err.code === 'NAME_TAKEN') {
      sendJson(res, 409, { ok: false, message: err.message });
      return;
    }
    if (err.code === 'DRAFT_QUOTA_EXCEEDED') {
      sendJson(res, 429, { ok: false, message: err.message });
      return;
    }
    console.error('[studio-draft-create]', err);
    sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

/** POST /api/sites/:用户名/:站名/publish：把草稿发布成一张全新的正式站（草稿保留）。 */
async function handleSitePublishDraft(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await findSiteHeaderByUsername(username, name);
  if (!site) {
    sendJson(res, 404, { ok: false, message: '没有这个站点' });
    return;
  }
  if (site.owner_id !== user.id && !user.isAdmin) {
    sendJson(res, 403, { ok: false, message: '只能发布自己的草稿' });
    return;
  }

  const body = await readBody(req, res);
  if (!body) return;

  const targetName = String(body.name ?? '').trim().toLowerCase();
  const checked = checkName(targetName);
  if (!checked.ok) {
    sendJson(res, 400, { ok: false, message: checked.reason });
    return;
  }

  const title = String(body.title ?? '').trim();
  const description = String(body.description ?? '').trim();
  const tag = String(body.tag ?? '').trim();

  if (title.length > SITE_TITLE_MAX) {
    sendJson(res, 400, { ok: false, message: `标题最多 ${SITE_TITLE_MAX} 字` });
    return;
  }
  if (description.length > SITE_DESC_MAX) {
    sendJson(res, 400, { ok: false, message: `简介最多 ${SITE_DESC_MAX} 字` });
    return;
  }
  if (!isValidSiteTag(tag)) {
    sendJson(res, 400, { ok: false, message: '内容标签不对' });
    return;
  }

  try {
    const created = await publishDraft({
      draftSiteId: site.id,
      ownerId: user.id,
      name: checked.name,
      title,
      description,
      tag,
    });
    sendJson(res, 201, {
      ok: true,
      site: {
        id: created.id,
        name: created.name,
        url: absoluteUrlForSite(originOf(req), user.username, created.name),
        viewUrl: urlForView(user.username, created.name),
      },
      fileCount: created.fileCount,
    });
  } catch (err) {
    if (err.code === 'NAME_TAKEN') {
      sendJson(res, 409, { ok: false, message: err.message });
      return;
    }
    if (err.code === 'QUOTA_EXCEEDED') {
      sendJson(res, 429, { ok: false, message: err.message });
      return;
    }
    if (err.code === 'NOT_DRAFT' || err.code === 'NOT_FOUND' || err.code === 'FORBIDDEN') {
      sendJson(res, 400, { ok: false, message: err.message });
      return;
    }
    console.error('[site-publish]', err);
    sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

/** 只允许操作自己名下的站点（草稿 / 对话都走这一层）。 */
async function ownDraftOrRespond(req, res, user, username, name) {
  const site = await findSiteHeaderByUsername(username, name);
  if (!site) {
    sendJson(res, 404, { ok: false, message: '没有这个站点' });
    return null;
  }
  if (site.owner_id !== user.id && !user.isAdmin) {
    sendJson(res, 403, { ok: false, message: '只能操作自己的站点' });
    return null;
  }
  return site;
}

/** GET /api/sites/:用户名/:站名/messages：工作区对话记录。
 *  不带 ?thread= 时取最近一个会话（兼容老前端），带上就取指定会话。 */
async function handleSiteMessagesList(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const threadId = Number(new URL(req.url, 'http://internal').searchParams.get('thread') ?? 0);
  if (threadId) {
    const thread = await findThread(site.id, threadId);
    if (!thread) {
      sendJson(res, 404, { ok: false, message: '这个会话不存在' });
      return;
    }
    sendJson(res, 200, {
      ok: true,
      thread,
      // 历史现在从 LangGraph 检查点读（site_messages 已停用）
      messages: await readThreadHistory(site.id, threadId),
    });
    return;
  }

  // 不带 threadId 的老接口：把这个会话的历史都拼出来
  const threads = await listThreads(site.id).catch(() => []);
  sendJson(res, 200, {
    ok: true,
    messages: await readSiteHistory(site.id, threads.map((t) => t.id)),
  });
}

/**
 * POST /api/sites/:用户名/:站名/messages：发一条消息，触发一轮 agent。
 *
 * 关键设计：**立刻返回 taskId，agent 在后台跑**。
 * 一轮 agent 要 5–60 秒，同步等会把 HTTP 挂住，nginx 一过 proxy_read_timeout 就是 504，
 * 前端还完全不知道结果。改成异步之后，前端能轮询进度、刷新页面回来结果还在。
 *
 * 带 threadId 时消息挂到那个会话上；不带就落到最近一个会话（没有就建一个）。
 */
async function handleSiteMessageAdd(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const body = await readBody(req, res);
  if (!body) return;

  const content = String(body.content ?? '').trim();
  // 只有图没文字是合法的（「看看这个图，照它改」），所以空文字+有图也放行
  const attachIds = Array.isArray(body.attachments)
    ? body.attachments.map(Number).filter((n) => Number.isInteger(n) && n > 0)
    : [];

  if (!content && !attachIds.length) {
    sendJson(res, 400, { ok: false, message: '说点什么再发送' });
    return;
  }
  if (content.length > SITE_MESSAGE_MAX) {
    sendJson(res, 413, { ok: false, message: `一条消息最多 ${SITE_MESSAGE_MAX} 字` });
    return;
  }
  if (attachIds.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    sendJson(res, 413, {
      ok: false,
      message: `一条消息最多带 ${MAX_ATTACHMENTS_PER_MESSAGE} 张图`,
    });
    return;
  }

  let thread;
  if (body.threadId) {
    thread = await findThread(site.id, Number(body.threadId));
    if (!thread) {
      sendJson(res, 404, { ok: false, message: '这个会话不存在' });
      return;
    }
  } else {
    thread = await ensureDefaultThread(site.id);
  }

  // 同一会话不许并发：两轮 agent 同时改同一批文件会互相踩
  const live = await findLiveTaskByThread(thread.id);
  if (live) {
    sendJson(res, 409, {
      ok: false,
      message: '这个对话还在生成中，等它跑完再发下一条',
      taskId: live.id,
    });
    return;
  }

  // 选哪个模型：会话记的优先，没记过才用后台设的默认模型。
  //
  // **不做静默降级**：会话记的模型如果被停用 / 删掉 / key 失效，直接报错让用户
  // 自己在下拉框里换一个。理由是悄悄换模型会让人以为自己还在用某个模型，
  // 排查问题时完全看不出真实情况（比如「我明明用的 Claude」）。
  let modelId = thread.model || null;
  if (!modelId) modelId = defaultModelId();

  const cfg = modelId ? resolveModel(modelId) : null;
  if (!cfg) {
    sendJson(res, 503, {
      ok: false,
      message: modelId
        ? `这个对话选的模型「${modelId}」已经不存在了，请在顶部换成别的模型再发。`
        : '还没有可用的模型。请让管理员在后台「模型配置」里添加一个模型。',
      code: 'NO_MODEL',
    });
    return;
  }
  if (!cfg.enabled) {
    sendJson(res, 503, {
      ok: false,
      message: `模型「${cfg.label}」已被管理员停用，请在顶部换成别的模型再发。`,
      code: 'MODEL_DISABLED',
    });
    return;
  }
  if (!modelApiKey(cfg)) {
    sendJson(res, 503, {
      ok: false,
      message: `模型「${cfg.label}」没有配置 API Key，请让管理员在后台补上。`,
      code: 'NO_KEY',
    });
    return;
  }
  if (!cfg.supportsTools) {
    sendJson(res, 400, {
      ok: false,
      message: `模型「${cfg.label}」不支持工具调用，没法替你改文件`,
      code: 'NO_TOOLS',
    });
    return;
  }

  try {
    await assertDailyQuota(user.id);
  } catch (err) {
    sendJson(res, 429, { ok: false, message: err.message, code: err.code });
    return;
  }

  // 用户消息不再写 site_messages（那张表已停用）。
  // 它会作为本轮的新增消息进 LangGraph，被检查点自动持久化。
  // 但接口返回体里还要带这条消息给前端做乐观更新，所以这里造一个等价的。
  const mine = {
    id: `local-${Date.now()}`,
    role: 'user',
    content,
    attach_ids: attachIds.join(','),
    created_at: new Date().toISOString(),
  };

  // 图片本体在后台任务里再读（这里少一次大 BLOB 查询）
  const attachments = attachIds.length
    ? await loadAttachmentBytes(site.id, attachIds)
    : [];

  const taskId = await createTask({
    siteId: site.id,
    threadId: thread.id,
    userId: user.id,
    model: modelId,
    // 用户输入和附件都记在任务行上 —— 刷新后靠它画用户气泡，
    // 不再去检查点里捞（那条路要靠内容匹配，中断轮必然对不上）。
    userText: content,
    attachIds,
  });

  // 后台跑，不阻塞响应
  setImmediate(() => {
    runAgentTask({
      taskId,
      cfg,
      site,
      userId: user.id,
      threadId: thread.id,
      mode: canonicalMode(thread.mode),
      userText: content,
      attachments,
    })
      .catch((err) => console.error('[agent-task]', err));
  });

  sendJson(res, 202, {
    ok: true,
    taskId,
    threadId: thread.id,
    user: mine,
    model: { id: modelId, label: cfg.label, model: cfg.model },
    // 当前模型看不了图时提早提示，别等模型说「我看不到」
    vision: Boolean(cfg.supportsVision),
    imageCount: attachments.length,
  });
}

/**
 * 后台跑一轮 agent：写进度 → 跑循环 → 落库结果。
 *
 * 这里要把所有异常都兜住 —— 它在 setImmediate 里跑，抛出去没人接，
 * 任务会永远卡在 running，前端就一直转圈。
 */
async function runAgentTask({
  taskId, cfg, site, userId, threadId, mode = 'code', userText, attachments = [],
}) {
  const progress = [];
  /**
   * 细粒度事件流（前端渲染「执行过程」用）：
   *   turn_start / llm_start / reasoning_delta / tool_start / tool_end / retry / step_end / turn_end
   */
  const events = [];
  /** 思考内容缓冲：模型的 reasoning 增量先拼在这里，再按「未落库的部分」切成事件 */
  let reasoningBuf = '';
  /** reasoningBuf 里已经落过库的字符数 —— 只追加它之后的新内容，避免重复 */
  let reasoningFlushed = 0;
  let lastReasonFlush = 0;
  /**
   * 正文（模型对用户说的话）缓冲 + 游标。
   *
   * 为什么要单独记一份：正文以前只累加进 `streamed`（最后写 agent_tasks.result），
   * 于是「模型每一步说的那句过渡话」在事件流里完全不存在 —— 面板只能显示
   * 「思考 + 工具」，看不到「我先看一下…」「现在改成亮色…」这些话。
   * 把它们也做成事件，前端才能按时间顺序把 思考 / 说话 / 工具 穿插起来。
   */
  let textBuf = '';
  let textFlushed = 0;
  let lastTextFlush = 0;
  /** 已经写进 agent_task_events 的事件条数（数组下标游标） */
  let appendedCount = 0;
  /** 下一次 appendEvents 用的起始 seq（因为 INSERT IGNORE，撞号不会报错但会丢行，必须自己维护） */
  let eventSeq = 1;
  // 登记取消句柄：用户点「停止」时由 /cancel 接口触发这个 signal
  const signal = registerRunningTask(taskId);

  // 流式文本缓冲：模型逐字吐出来时先攒在这里，节流写库。
  // 每来一个字就写库会把 agent_tasks 表写热（一次回复上千个字 = 上千次 UPDATE）。
  // 250ms 是折中：再快对 MySQL 不友好，再慢前端看起来就「一段一段跳」。
  // 前端轮询间隔配成 300ms，两者错开一点，体感更接近逐字。
  let streamed = '';
  let lastFlush = 0;
  const FLUSH_MS = 250;
  const flushPartial = (force = false) => {
    const now = Date.now();
    if (!force && now - lastFlush < FLUSH_MS) return;
    lastFlush = now;
    updatePartial(taskId, streamed).catch(() => {});
  };

  /**
   * 把事件流写库。
   *
   * 双写：
   *   1. updateProgress → agent_tasks.events（整包快照，v1 回退用）
   *   2. appendEvents   → agent_task_events（只追加，v2 主路径）
   *
   * 第 2 条是这次改造的重点：老路径每次都要重写整包 JSON，越跑越慢、
   * 还要截断（截断会切坏结构）。新路径只写「这轮新增的几条」。
   */
  const pushEvents = (id, list) => {
    updateProgress(id, events.length, progress, list).catch(() => {});

    // 只追加还没写过的部分：eventSeq 是「下一条该用的 seq」
    if (list.length > appendedCount) {
      const fresh = list.slice(appendedCount);
      appendedCount = list.length;

      // **seq 必须在这里同步预留，不能在 then 回调里才加。**
      //
      // 踩过的坑：原来写的是
      //     appendEvents(id, fresh, eventSeq).then(next => { eventSeq = next })
      // 看起来没问题，但 pushEvents 是**同步连续调用**的（一个工具跑完会接连
      // 触发 tool_end、step_end、turn_end，中间没有 await）。第二次调用时
      // 第一次的 Promise 还没 resolve，eventSeq 仍是旧值 —— 于是两批事件
      // 用了重叠的 seq，INSERT IGNORE 把后写的那批**整行静默丢弃**。
      // 症状就是：库里 tool_start 有 5 条、tool_end 只剩 2 条，
      // 界面上工具行有「开始」没有「结果」，看着像「思维链丢了」。
      const startSeq = eventSeq;
      eventSeq = startSeq + fresh.length;   // 先占位，且是同步的
      appendEvents(id, fresh, startSeq)
        .catch(() => { /* 事件写失败不能影响生成 */ });
    }
  };

  /**
   * 把「还没落库的思考增量」追加成事件。
   *
   * **每次调用都 push 一条新事件，绝不原地修改已有事件。**
   *
   * 这里踩过一个非常隐蔽的坑（2026-11）：
   *   为了少写几行，曾经把新增量 `+=` 到数组末尾已有的事件对象上。
   *   但 pushEvents 的增量游标是按**数组长度**算的：
   *       const fresh = list.slice(appendedCount);
   *       appendedCount = list.length;
   *   原地修改后长度不变 → pushEvents 认为「没有新事件」→ **一个字节都不写**。
   *   症状：库里只剩第一次 push 的那 2–3 个字，而内存和日志里是全的，
   *   用户看到的就是「思考内容怎么缺了」。
   *
   *   想用 pop+push 或退游标来救都⾏不通：appendEvents 是 INSERT IGNORE
   *   按 (task_id, seq) 写的，重写会换 seq 造成重复行。
   *
   * 写入频率用**节流**控制，而不是靠合并：
   *   250ms 一次 ≈ 每秒 4 条，一段 20 秒的思考约 80 条事件，
   *   完全可接受，也不再需要合并那套容易出错的逻辑。
   *
   * @param {boolean} force 强制刷（工具开始/结束时用，保证顺序边界清晰）
   */
  const flushReasoning = (force = false) => {
    if (reasoningBuf.length <= reasoningFlushed) return;
    const now = Date.now();
    if (!force && now - lastReasonFlush < FLUSH_MS) return;

    const delta = reasoningBuf.slice(reasoningFlushed);
    reasoningFlushed = reasoningBuf.length;
    lastReasonFlush = now;

    // 单条别太大：8KB 切一段，避免一条事件撑爆行
    const CHUNK = 8000;
    for (let i = 0; i < delta.length; i += CHUNK) {
      events.push({ type: 'reasoning_delta', text: delta.slice(i, i + CHUNK), at: now });
    }
  };

  /**
   * 把「还没落库的正文增量」追加成 text 事件。
   *
   * 和 flushReasoning 的区别：正文是**给用户看的话**，不是内心戏。
   * 前端据此在时间线里插一段正常颜色的段落，读起来就是
   * 「想了 → 说了 → 做了 → 又想了 → 又说了」。
   *
   * @param {boolean} force 强制刷（工具开始/轮次结束时用，保证顺序边界清晰）
   */
  const flushText = (force = false) => {
    if (textBuf.length <= textFlushed) return;
    const now = Date.now();
    if (!force && now - lastTextFlush < FLUSH_MS) return;

    const delta = textBuf.slice(textFlushed);
    textFlushed = textBuf.length;
    lastTextFlush = now;

    const CHUNK = 8000;
    for (let i = 0; i < delta.length; i += CHUNK) {
      events.push({ type: 'text', text: delta.slice(i, i + CHUNK), at: now });
    }
  };

  /**
   * **统一的落库调度**：永远按「思考 → 正文」的固定顺序刷。
   *
   * 为什么必须统一（这是本地代码引入错序的第二个根源）：
   *   flushReasoning 和 flushText 各有一个 250ms 的节流计时器，
   *   两者**独立触发**。思考往往比正文早开始几百毫秒，
   *   于是可能出现「思考的剩余部分」比「正文」晚一个周期才落：
   *       t=0   R1 落
   *       t=120 T1 落
   *       t=250 R2 落     ← 顺序变成 R1 T1 R2，界面就是「想/说/想」
   *
   *   上游网关本身是「整段思考推完才推正文」（实测确认），
   *   所以只要我们**每次都先把思考刷完再刷正文**，落库顺序就和上游一致。
   *
   * @param {boolean} force 是否忽略节流立即刷（工具/轮次边界用）
   */
  const flushBoth = (force = false) => {
    flushReasoning(force);
    flushText(force);
  };

  try {
    await markRunning(taskId);

    // 历史不再从 site_messages 读 —— 检查点是唯一来源，
    // runAgent 只传本轮新增消息，历史靠 checkpointer 自动追加。
    //
    // 压缩（compact）仍然保留：它把很久以前的对话压成摘要，
    // 由 agent 节点在需要时注入 system prompt。这里只负责「要不要压」和取摘要。

    // 会话太长就先压一次（超出阈值才真的调模型，否则这行几乎零开销）
    let summary = '';
    try {
      const compactResult = await compactThread({ threadId, rows: await readThreadHistory(site.id, threadId) });
      if (compactResult.compacted) {
        summary = compactResult.summary;
        console.log(
          `[compact] thread=${threadId} 压了 ${compactResult.compactedCount} 条，`
          + `${compactResult.beforeTokens} → ${compactResult.summaryTokens} token`,
        );
      }
    } catch (err) {
      // 压缩失败不影响这一轮
      console.error('[compact]', err?.message ?? err);
    }
    // 压缩后重新取一次摘要（compactThread 成功时已经写库了）
    if (!summary) {
      const st = await getThreadSummary(threadId);
      summary = st.summary;
    }

    const result = await runAgent({
      cfg,
      site,
      userId,
      userText,
      mode,
      attachments,
      summary,
      signal,
      // 传给 LangGraph 当 checkpoint 的 thread_id：同一会话共一条检查点链，
      // 崩溃后能用同一个 threadId 续跑
      threadId,
      // 流式：正文和思考分开落库。
      // 思考内容不混进正文（否则最终回复里会掺进模型的内心戏），
      // 而是单独攒一份，按增量切成 reasoning_delta 事件给前端折叠显示。
      //
      // 正文（text）也做成事件 —— 模型每一步都会对用户说一句过渡话
      //（"我先看一下…" / "现在改成亮色…"），这些话串起整个执行过程。
      // 以前它们只进 agent_tasks.result，面板里看不到，时间线是断的。
      onDelta: (text, kind) => {
        if (kind === 'reasoning') {
          reasoningBuf += text;
          // 思考**立即落库，不节流**。
          //
          // 为什么要去掉节流（2026-11 实测后改）：
          //   以前思考也用 250ms 节流，结果 reasoning 被切成「前半段 / ... 后半段」
          //   两次落库。而正文往往在这两次之间开始到达，最终顺序变成
          //       R(前半) → T → R(后半)
          //   这正是界面上「半句话 / 一段思考 / 另外半句」的成因。
          //
          //   上游网关本身是「整段思考推完才推正文」（实测 401 次 onDelta
          //   的原始顺序是纯 R → T，没有交错），所以只要思考一到就落，
          //   正文自然不会插到它中间。
          //
          //   写入频率：思考是 token 级推送，这里每个 chunk 都会落一次。
          //   pushEvents 本身有 appendEvents 的批量 INSERT，且失败静默，
          //   实测开销可接受（一轮通常几百次，每次一行）。
          flushBoth(true);
          pushEvents(taskId, events);
          return;
        }
        streamed += text;
        textBuf += text;
        // 正文保持节流（250ms）：它比思考长得多，逐 token 落库没必要。
        // 走 flushBoth 是为了顺带把任何漏网的思考先刷出去（顺序保险）。
        if (textBuf.length > textFlushed) {
          flushBoth(false);
          pushEvents(taskId, events);
        }
        flushPartial();
      },
      onStep: (step) => {
        // 保留老的 summary 数组（兼容老前端 + 用于版本标签里的「改了 N 处」）
        progress.push({
          name: step.name,
          ok: step.ok,
          path: step.path,
          error: step.error,
          at: Date.now(),
        });
        // 开始调工具了，说明这一轮的「说话」部分告一段落：立刻落一次
        flushPartial(true);
        // 思考和正文都要在工具之前落完，保证「先想、再说、再做」的顺序不乱
        flushBoth(true);
        // 进度写库失败不能影响主流程，吞掉
        updateProgress(taskId, step.step, progress, events).catch(() => {});
      },
      // 细粒度事件流：前端渲染成可折叠的「执行过程」
      onEvent: (event) => {
        // 工具事件是天然的「顺序边界」：落它之前先把攒着的思考和正文刷出去，
        // 否则会出现「工具结果排在思考前面」这种顺序错乱。
        //
        // turn_end 必须算边界：它一旦进数组，deriveTrace 就认为这一轮结束了。
        // 要是之后还追加 reasoning_delta，那截思考会被算成「下一轮」——
        // 界面上会凭空多出一个只有思考内容、没有任何工具的空轮。
        if (event.type === 'tool_start' || event.type === 'tool_end'
          || event.type === 'retry' || event.type === 'llm_start'
          || event.type === 'turn_end') {
          flushBoth(true);
        }
        events.push(event);
        // 工具跑完/模型开始思考/重试，都是值得立刻刷新的节点
        pushEvents(taskId, events);
      },
    });

    // 收尾：最后一段思考和正文（可能还没节流出去）必须落库，否则刷新后少一截
    flushBoth(true);
    pushEvents(taskId, events);

    // 记一个版本（状态点）。语义是「改完之后的样子」，所以必须在循环结束后记。
    // 被用户中断时也要记 —— 中断前已经改的文件必须能回滚/能再看到。
    const changed = result.toolCalls.filter((t) => t.ok).length;
    let saved = null;
    if (changed > 0) {
      saved = await commitVersion({
        siteId: site.id,
        threadId,
        label: result.abortedByUser
          ? `已停止 · 改了 ${changed} 处`
          : `${cfg.label} · 改了 ${changed} 处`,
      }).catch(() => null);
    }

    const replyText = result.text;

    // 回复不再写 site_messages —— agent 的 AIMessage 已经由检查点持久化。
    // 任务表和检查点各管一摊：任务表给前端轮询进度，检查点给历史和恢复。
    const reply = { id: `task-${taskId}`, role: 'agent', content: replyText };

    if (result.abortedByUser) {
      await cancelTask(taskId, { text: replyText, steps: progress });
    } else {
      await finishTask(taskId, { text: replyText, steps: progress, usage: result.usage });
    }

    // 版本没存成（超上限）时，得让用户知道「这次改没有版本可回退」，
    // 同时把当前状态标成「已修改」，界面上不会假装它还等于某个版本。
    if (saved && saved.skipped) {
      await markDirty(site.id).catch(() => {});
      // 这条提醒只走任务表（前端从 task.text 能看到），不进检查点
      console.warn('[agent] 版本未保存:', saved.reason);
    }

    return { reply, saved };
  } catch (err) {
    const message = err instanceof LlmError
      ? `${err.message}${err.detail ? `（${String(err.detail).slice(0, 120)}）` : ''}`
      : (err?.message || '生成失败了');

    console.error('[agent-task]', taskId, err?.code ?? '', message);

    // 失败给用户一句人话：进任务表，前端从 task.error 显示
    await failTask(taskId, message, progress).catch(() => {});
  } finally {
    // 不管什么结局都要摘掉取消句柄，否则 Map 会一直涨
    unregisterRunningTask(taskId);
  }
}

/**
 * POST /api/agent/tasks/:id/cancel：停止一轮正在跑的 agent。
 *
 * 只置取消信号，不直接改数据库状态 —— 真正的收尾（存快照、写回复、标状态）
 * 由 runAgentTask 在循环跳出后完成，那样才能保证「已改的文件有快照」。
 */
async function handleAgentTaskCancel(req, res, [taskId]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const row = await findTask(taskId);
  if (!row) {
    sendJson(res, 404, { ok: false, message: '没有这个任务（可能已经过期）' });
    return;
  }
  if (row.user_id !== user.id && !user.isAdmin) {
    sendJson(res, 403, { ok: false, message: '不能操作别人的任务' });
    return;
  }

  if (row.status !== 'queued' && row.status !== 'running') {
    sendJson(res, 409, {
      ok: false,
      message: '这个任务已经结束了',
      status: row.status,
    });
    return;
  }

  const outcome = cancelRunningTask(taskId);
  if (outcome === 'not-running') {
    // 任务在库里是 running，但内存里没有句柄：通常是进程重启后的残留。
    // 直接标成已取消，免得前端一直轮询。
    await cancelTask(taskId, { text: '这个任务已经中断了' }).catch(() => {});
    sendJson(res, 200, { ok: true, status: 'cancelled', note: '任务已中断' });
    return;
  }

  sendJson(res, 200, { ok: true, status: 'cancelling' });
}

// ---------------------------------------------------------------- 会话（thread）

/** 把「会话不存在 / 不属于这个站」统一成一次 404。 */
async function threadOrRespond(res, site, threadId) {
  const thread = await findThread(site.id, Number(threadId));
  if (!thread) {
    sendJson(res, 404, { ok: false, message: '这个会话不存在' });
    return null;
  }
  return thread;
}

/** GET /api/sites/:u/:n/threads：列出一个草稿的全部会话。 */
async function handleThreadsList(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const threads = await listThreads(site.id);
  sendJson(res, 200, { ok: true, threads });
}

/** POST /api/sites/:u/:n/threads：新建会话（title / model 都可选）。 */
async function handleThreadCreate(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const body = await readBody(req, res);
  if (!body) return;

  const title = String(body.title ?? '').trim().slice(0, 120);
  // 模型 id 归一化：老前端可能传 'fast' 这类别名，统一存成真实 id
  const model = canonicalModelId(String(body.model ?? '').trim()) ?? '';
  const mode = canonicalMode(String(body.mode ?? '').trim());
  const thread = await createThread(site.id, { title, model, mode });

  sendJson(res, 201, { ok: true, thread });
}

/** PUT /api/sites/:u/:n/threads/:id：改标题 / 换模型 / 换模式。 */
async function handleThreadUpdate(req, res, [username, name, id]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const thread = await threadOrRespond(res, site, id);
  if (!thread) return;

  const body = await readBody(req, res);
  if (!body) return;

  const patch = {};
  if (body.title !== undefined) {
    const title = String(body.title).trim().slice(0, 120);
    if (!title) {
      sendJson(res, 400, { ok: false, message: '标题不能是空的' });
      return;
    }
    patch.title = title;
  }
  if (body.model !== undefined) {
    const model = canonicalModelId(String(body.model).trim());
    if (!model) {
      sendJson(res, 400, { ok: false, message: '没有这个模型' });
      return;
    }
    patch.model = model;
  }
  if (body.mode !== undefined) {
    const raw = String(body.mode).trim();
    if (!MODES[raw]) {
      sendJson(res, 400, { ok: false, message: '模式只能是 chat 或 code' });
      return;
    }
    patch.mode = raw;
  }

  await updateThread(thread.id, patch);
  sendJson(res, 200, { ok: true, thread: await findThread(site.id, thread.id) });
}

/**
 * POST /api/sites/:u/:n/threads/:id/compact：手动重新压缩这个会话。
 *
 * 自动压缩是在每轮对话开始时按水位线触发的；这个接口给用户一个「立即整理」的按钮，
 * 也可以用来在我调完 prompt 之后重新生成摘要。
 */
async function handleThreadCompact(req, res, [username, name, id]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const thread = await threadOrRespond(res, site, id);
  if (!thread) return;

  const body = await readBody(req, res);
  if (!body) return;

  // reset=true 表示先清掉旧摘要重新压（用户觉得摘要不准时用）
  if (body.reset === true) await clearThreadSummary(thread.id);

  try {
    const rows = await readThreadHistory(site.id, thread.id);
    const result = await compactThread({ threadId: thread.id, rows });
    sendJson(res, 200, { ok: true, ...result });
  } catch (err) {
    console.error('[compact-manual]', err);
    sendJson(res, 500, { ok: false, message: err.message || '压缩失败' });
  }
}

/** DELETE /api/sites/:u/:n/threads/:id：删会话，消息跟着级联删。 */
async function handleThreadDelete(req, res, [username, name, id]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const thread = await threadOrRespond(res, site, id);
  if (!thread) return;

  // 删会话要连 LangGraph 的检查点一起清 —— 检查点表没有外键，不显式清会留孤儿行
  await deleteThreadWithCheckpoints(site.id, thread.id);
  sendJson(res, 200, { ok: true });
}

/** GET /api/sites/:u/:n/threads/:id/messages：指定会话的消息。 */
async function handleThreadMessages(req, res, [username, name, id]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const thread = await threadOrRespond(res, site, id);
  if (!thread) return;

  // 历史从检查点读。检查点不存附件 id（图片只在当轮发给模型，不进长期历史），
  // 所以 attach_ids 统一给空串，下面的附件补全逻辑自然跳过。
  const messages = (await readThreadHistory(site.id, thread.id)).map((m) => ({
    ...m,
    attach_ids: '',
  }));

  // 把 attach_ids 拆成数组并补上图片元信息（不含字节，前端按 id 单独取图）。
  // 一次批量查，避免每条消息一个查询。
  const allIds = [...new Set(
    messages.flatMap((m) => String(m.attach_ids || '').split(',').filter(Boolean).map(Number)),
  )];
  const metas = allIds.length ? await listAttachmentMeta(site.id, allIds) : [];
  const metaById = new Map(metas.map((m) => [Number(m.id), m]));

  // 把这一轮轮的执行过程（思考 / 工具调用 / 耗时）一起带回去。
  // 前端靠它重建「已完成 · N 步操作」那个折叠面板 —— 以前只有轮询时才有，
  // 刷新一次就全丢了（用户报的问题）。
  //
  // 事件不再从 agent_tasks.events 里读（那一列是整包快照，可能被截坏），
  // 改成批量查 agent_task_events，查不到再回退 v1。一次查询，避免 N+1。
  const taskRows = await listTasksByThread(thread.id);
  const eventsByTask = await loadEventsForTasks(taskRows);

  // 任务上的图片也要补元信息：任务行自带「用户气泡」所需的一切，
  // 所以附件 id 得在这里一起解析，不能再靠 messages 那条路。
  const taskAttachIds = [...new Set(
    taskRows.flatMap((r) => String(r.attach_ids || '').split(',').filter(Boolean).map(Number)),
  )];
  const taskMetas = taskAttachIds.length ? await listAttachmentMeta(site.id, taskAttachIds) : [];
  const taskMetaById = new Map(taskMetas.map((m) => [Number(m.id), m]));

  // 诊断：老任务没有 user_text，刷新后只能画「面板 + 回复气泡」（没有用户气泡）。
  // 这是**预期行为**（存量数据不迁移），但量大的话值得留一条日志。
  if (taskRows.length) {
    const legacy = taskRows.filter((r) => r.user_text == null).length;
    if (legacy > 0) {
      console.warn(
        `[agent] thread=${thread.id} 有 ${legacy}/${taskRows.length} 条老任务没有 user_text，`
        + '刷新后这些轮次不显示用户气泡（新任务不受影响）',
      );
    }
  }

  sendJson(res, 200, {
    ok: true,
    thread,
    messages: messages.map((m) => {
      const ids = String(m.attach_ids || '').split(',').filter(Boolean).map(Number);
      return {
        ...m,
        attachIds: ids,
        attachments: ids.map((id) => metaById.get(id)).filter(Boolean),
      };
    }),
    // 任务侧现在是**自足**的：每条任务自带 userText / attachIds / text / view，
    // 前端按任务顺序渲染即可，不需要再和 messages 做内容配对。
    tasks: taskRows.map((row) => {
      const task = publicTask(row, eventsByTask.get(row.id) ?? null);
      // 真正取图走 GET /attachments/:id，这里只给元信息（不含字节）
      task.attachments = (task.attachIds ?? [])
        .map((id) => taskMetaById.get(id))
        .filter(Boolean);
      return task;
    }),
  });
}

/**
 * POST /api/sites/:u/:n/attachments?threadId=
 * 上传一张图（原始二进制），返回 attachment id。
 *
 * 用原始字节而不是 multipart：前端用 File.arrayBuffer() 直接发，
 * 不需要引 multipart 解析库（本项目零依赖）。
 */
async function handleAttachmentUpload(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const threadIdRaw = new URL(req.url, 'http://internal').searchParams.get('threadId');
  let threadId = null;
  if (threadIdRaw) {
    const thread = await findThread(site.id, Number(threadIdRaw));
    if (!thread) {
      sendJson(res, 404, { ok: false, message: '这个会话不存在' });
      return;
    }
    threadId = thread.id;
  }

  // 图片比文本大，单独放宽上限（单张 20 MB，见 lib/config.js）。
  // 前端会先归一化到长边 2048（约 300 KB）再传，所以走不到这个上限；
  // 放宽到 20 MB 是为了「用户从手机直接拖原图」时不至于被一句 4 MB 挡在门外。
  const bytes = await readFileBody(req, res, MAX_ATTACHMENT_BYTES);
  if (!bytes) return;
  if (!bytes.length) {
    sendJson(res, 400, { ok: false, message: '图片是空的' });
    return;
  }

  try {
    const saved = await saveAttachment({
      siteId: site.id,
      threadId,
      userId: user.id,
      bytes,
    });
    sendJson(res, 201, { ok: true, attachment: saved });
  } catch (err) {
    if (err.code === 'BAD_IMAGE' || err.code === 'IMAGE_TOO_LARGE'
        || err.code === 'IMAGE_TOO_MANY_PIXELS') {
      sendJson(res, 400, { ok: false, message: err.message, code: err.code });
      return;
    }
    if (err.code === 'ATTACH_QUOTA_EXCEEDED') {
      sendJson(res, 413, {
        ok: false,
        message: err.message,
        code: err.code,
        used: err.used,
        limit: err.limit,
      });
      return;
    }
    throw err;
  }
}

/** GET /api/sites/:u/:n/attachments/:id：取图片本体（前端 <img src> 用）。 */
async function handleAttachmentGet(req, res, [username, name, id]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const row = await getAttachment(site.id, Number(id));
  if (!row) {
    sendJson(res, 404, { ok: false, message: '没有这张图' });
    return;
  }

  const buf = Buffer.from(row.bytes);
  res.writeHead(200, {
    'Content-Type': row.mime,
    'Content-Length': buf.length,
    // 图片是不可变的（id 唯一），可以长缓存
    'Cache-Control': 'private, max-age=86400, immutable',
    'X-Content-Type-Options': 'nosniff',
    // 用户的图，别让 CDN / 代理缓存
    'Content-Disposition': 'inline',
  });
  res.end(buf);
}

// ---------------------------------------------------------------- 版本与回滚

/**
 * GET /api/sites/:u/:n/versions：版本列表 + 当前指针。
 * 返回 { current: {seq, dirty}, versions: [{seq, label, kind, size, createdAt}] }
 */
async function handleVersionsList(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const { current, versions } = await listVersions(site.id);
  sendJson(res, 200, { ok: true, current, versions });
}

/**
 * POST /api/sites/:u/:n/versions/:seq/restore：把文件恢复到某一版。
 *
 * 语义（用户确认过）：回滚**不产生新编号**，只是把当前指针指回去。
 * 列表里 1/2/3/4 原样保留，当前版本栏变成 2。
 */
async function handleVersionRestore(req, res, [username, name, seq]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  try {
    const result = await restoreVersion(site.id, Number(seq));
    sendJson(res, 200, { ok: true, ...result });
  } catch (err) {
    if (err.code === 'NOT_FOUND') {
      sendJson(res, 404, { ok: false, message: '没有这个版本' });
      return;
    }
    console.error('[version-restore]', err);
    sendJson(res, 500, { ok: false, message: err.message || '恢复失败' });
  }
}

// ---------------------------------------------------------------- 导出

/** GET /api/sites/:u/:n/export：把整站打成 zip 下载（草稿和正式站都能导）。 */
async function handleSiteExport(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  const list = await listSiteFiles(site.id);
  if (list.length === 0) {
    // 老的「单 HTML 站」内容存在 sites.html 里，没有 site_files
    const legacy = await findSiteByUsername(username, name);
    if (legacy && legacy.html && legacy.html.trim() !== '') {
      const buf = buildZip([{ path: 'index.html', content: Buffer.from(legacy.html, 'utf8') }]);
      sendZip(res, `${name}.zip`, buf);
      return;
    }
    sendJson(res, 404, { ok: false, message: '这个站点还没有文件可以导出' });
    return;
  }

  const entries = [];
  let total = 0;
  for (const f of list) {
    const content = await getSiteFile(site.id, f.path);
    if (content === null) continue;
    total += content.length;
    // 单次导出上限：再大就是几十分钟的下载，用户也不会用浏览器下这么大的站
    if (total > MAX_EXPORT_BYTES) {
      sendJson(res, 413, {
        ok: false,
        message: `站点太大了（超过 ${Math.round(MAX_EXPORT_BYTES / 1024 / 1024)} MB），暂时不支持在线导出`,
      });
      return;
    }
    entries.push({ path: f.path, content });
  }

  const buf = buildZip(withDirs(entries));
  sendZip(res, `${name}.zip`, buf);
}

/** 下发一个 zip 响应（附件下载）。 */
function sendZip(res, filename, buf) {
  // 文件名可能含中文，按 RFC 6266 走 filename*= 形式，老浏览器退回 ASCII 版
  const ascii = String(filename).replace(/[^\x20-\x7e]/g, '_');
  res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Length': buf.length,
    'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(buf);
}

// ---------------------------------------------------------------- 工具集（给前端/调试用）

/** GET /api/agent/tools：agent 能用哪些工具 + 可用模型清单。 */
async function handleAgentTools(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const defaultModel = defaultModelId();
  const models = await publicModelList(defaultModel);

  sendJson(res, 200, {
    ok: true,
    tools: toolCatalog(),
    // 接入模型时直接把这个塞进请求体的 tools 字段
    schemas: toolSchemas(),
    names: AGENT_TOOL_NAMES,
    // 模型清单只给 id / 名字 / 能力，**绝不带 key 和 baseURL**
    models,
    defaultModel,
    // 模式清单：chat（只回答） / code（能改文件）
    modes: publicModeList(),
    // 一个都没有说明还没配 key，前端据此把输入框改成「未接模型」状态
    ready: Boolean(defaultModel),
  });
}

/** GET /api/agent/tasks/:id：轮询一轮 agent 的进度和结果。 */
async function handleAgentTask(req, res, [taskId]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const row = await findTask(taskId);
  if (!row) {
    sendJson(res, 404, { ok: false, message: '没有这个任务（可能已经过期）' });
    return;
  }
  // 只能看自己的任务
  if (row.user_id !== user.id && !user.isAdmin) {
    sendJson(res, 403, { ok: false, message: '不能看别人的任务' });
    return;
  }

  // 事件优先从 agent_task_events（v2，只追加、不会被截坏）读，
  // 读不到再回退 agent_tasks.events（v1，老任务）。见 loadTaskEvents 的注释。
  const events = await loadTaskEvents(row);
  sendJson(res, 200, { ok: true, task: publicTask(row, events) });
}

/**
 * POST /api/sites/:u/:n/agent/tool：手动执行一个工具（不经过模型）。
 *
 * 这条接口的用途有两个，都很实际：
 *   1. 接模型之前，用它验证工具本身对不对（改文件、看快照、回滚）；
 *   2. 前端以后要做「手动操作」按钮时，直接复用同一套工具实现。
 * 它和 agent 循环走的是**完全相同的代码路径**，所以验证过就等于 agent 的工具有效。
 */
async function handleAgentToolRun(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const body = await readBody(req, res);
  if (!body) return;

  const toolName = String(body.tool ?? '').trim();
  const args = body.args && typeof body.args === 'object' ? body.args : {};
  if (!AGENT_TOOL_NAMES.includes(toolName)) {
    sendJson(res, 400, {
      ok: false,
      message: `没有这个工具：${toolName}。可用：${AGENT_TOOL_NAMES.join(', ')}`,
    });
    return;
  }

  const threadId = body.threadId ? Number(body.threadId) : null;
  const thread = threadId ? await findThread(site.id, threadId) : null;

  try {
    const result = await runAgentTool(toolName, args, {
      siteId: site.id,
      userId: user.id,
    });
    // 手工执行工具也是「一次改动」：记一个版本，历史里能看到
    const version = await commitVersion({
      siteId: site.id,
      threadId: thread ? thread.id : null,
      label: `手动执行 ${toolName}`,
    }).catch(() => null);
    sendJson(res, 200, { ok: true, tool: toolName, result, version });
  } catch (err) {
    if (err instanceof AgentToolError) {
      sendJson(res, 400, { ok: false, message: err.message });
      return;
    }
    console.error('[agent-tool]', err);
    sendJson(res, 500, { ok: false, message: err.message || '工具执行失败' });
  }
}

// ---------------------------------------------------------------- 卡片自定义封面

/** 封面 ETag：换图后 updated_at 一定变，配合 size 足够区分；走 sha1 收敛成短串。 */
function coverEtag(cover) {
  return `"${createHash('sha1').update(`${cover.updatedAt}#${cover.size}`).digest('hex')}"`;
}

/** If-None-Match 是否命中（支持逗号分隔的多值与 *）。 */
function ifNoneMatchHit(req, etag) {
  const raw = String(req.headers['if-none-match'] ?? '').trim();
  if (!raw) return false;
  return raw.split(',').map((s) => s.trim()).some((s) => s === '*' || s === etag);
}

/** 上传/覆盖卡片自定义封面：作者本人或管理员，≤ MAX_COVER_BYTES，按文件头嗅探类型。 */
async function handleSiteCoverUpload(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  // 超限由 readFileBody 自己回 413（它会把多余的字节读干）
  const bytes = await readFileBody(req, res, MAX_COVER_BYTES);
  if (!bytes) return;
  if (bytes.length === 0) {
    sendJson(res, 400, { ok: false, message: '没有拿到图片内容' });
    return;
  }

  try {
    const { mime, size } = await setSiteCover(site.id, bytes);
    sendJson(res, 200, { ok: true, size, mime });
  } catch (err) {
    if (err.code === 'INVALID_IMAGE') {
      sendJson(res, 400, { ok: false, message: '只支持 png / jpg / webp / gif 图片' });
      return;
    }
    if (err.code === 'TOO_LARGE') {
      sendJson(res, 413, { ok: false, message: '封面太大了，上限 2 MB' });
      return;
    }
    console.error('[site-cover-upload]', err);
    sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

/** 移除卡片自定义封面。没有封面也回 ok（幂等）。 */
async function handleSiteCoverDelete(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await ownSiteOrRespond(req, res, user, username, name);
  if (!site) return;

  await removeSiteCover(site.id);
  sendJson(res, 200, { ok: true });
}

/**
 * 取卡片自定义封面：公开接口，不要求登录（广场 / 创作者主页的卡片匿名可见）。
 * 平台自己的图片资源，是普通响应，**不套沙箱 CSP**（那是给用户页面的）。
 * no-cache + ETag：换图后卡片必须立刻更新，没换图的重复请求只花 304。
 */
async function handleSiteCoverImage(req, res, [username, name]) {
  const site = await findSiteHeaderByUsername(username, name);
  if (!site || site.status !== 'active') {
    sendJson(res, 404, { ok: false, message: '没有这个站点' });
    return;
  }

  const cover = await getSiteCover(site.id);
  if (!cover) {
    sendJson(res, 404, { ok: false, message: '这个站点还没有设置封面' });
    return;
  }

  const etag = coverEtag(cover);
  const baseHeaders = {
    'Cache-Control': 'no-cache',
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
  };

  if (ifNoneMatchHit(req, etag)) {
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

// ---------------------------------------------------------------- 社区互动接口（阶段 1 数据层）

/** 按「作者用户名 + 站名」取站点头部，不存在时已回 404 并返回 null。 */
async function siteHeaderOrRespond(res, username, name) {
  const site = await findSiteHeaderByUsername(username, name);
  if (!site) {
    sendJson(res, 404, { ok: false, message: '没有这个站点' });
    return null;
  }
  return site;
}

/** 已下线的站点不再接受新的互动（看统计和评论列表没关系）。 */
function activeSiteOrRespond(res, site) {
  if (site.status !== 'active') {
    sendJson(res, 451, { ok: false, message: '站点已下线，暂停互动' });
    return null;
  }
  return site;
}

/** 互动数字汇总。公开接口，登录后附带「我是否赞过 / 藏过」。 */
async function handleSiteStats(req, res, [username, name]) {
  const site = await siteHeaderOrRespond(res, username, name);
  if (!site) return;

  const viewer = await currentUser(req);
  // 附带站点与作者信息，观看包装页一次请求全拿到
  const authorRow = await findUserById(site.owner_id);
  sendJson(res, 200, {
    ok: true,
    stats: await siteStats(site.id, viewer?.id ?? null),
    site: {
      name: site.name,
      title: site.title || site.name,
      description: site.description,
      tag: site.tag,
      tagLabel: tagLabelOf(site.tag),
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

async function handleSiteLike(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await siteHeaderOrRespond(res, username, name);
  if (!site || !activeSiteOrRespond(res, site)) return;

  await likeSite(site.id, user.id);
  sendJson(res, 200, { ok: true, liked: true, likes: await countLikes(site.id) });
}

async function handleSiteUnlike(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await siteHeaderOrRespond(res, username, name);
  if (!site) return;

  await unlikeSite(site.id, user.id);
  sendJson(res, 200, { ok: true, liked: false, likes: await countLikes(site.id) });
}

/** 投币：和点赞不同，这是不可撤回的一次性事件（没有对应的 DELETE 接口）。
 *  body `{count: 1|2}`，不传按 1 枚。 */
async function handleSiteCoin(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await siteHeaderOrRespond(res, username, name);
  if (!site || !activeSiteOrRespond(res, site)) return;

  if (site.owner_id === user.id) {
    sendJson(res, 400, { ok: false, message: '不能给自己的页面投币' });
    return;
  }

  const body = await readBody(req, res);
  if (!body) return;

  // 只接受 1 或 2：数量来自前端的两个按钮，不让人传 0 或负数
  const count = body.count === undefined ? 1 : Number(body.count);
  if (!Number.isInteger(count) || count < 1 || count > MAX_COINS_PER_SITE) {
    sendJson(res, 400, { ok: false, message: `一次投 1 到 ${MAX_COINS_PER_SITE} 枚` });
    return;
  }

  try {
    const result = await chargeCoins({ siteId: site.id, siteOwnerId: site.owner_id, giverId: user.id, count });
    sendJson(res, 200, { ok: true, ...result });
  } catch (err) {
    if (err.code === 'COIN_LIMIT' || err.code === 'COIN_SHORT') {
      sendJson(res, err.code === 'COIN_SHORT' ? 402 : 409, { ok: false, message: err.message });
      return;
    }
    console.error('[site-coin]', err);
    sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

/** 我的硬币页数据：余额、配额、流水。 */
async function handleCoinsSummary(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  sendJson(res, 200, {
    ok: true,
    balance: await coinBalance(user.id),
    quota: await siteQuota(user.id),
    received: await coinsReceived(user.id),
    ledger: (await listLedger(user.id)).map((row) => ({
      delta: Number(row.delta),
      reason: row.reason,
      at: row.created_at,
    })),
  });
}

/** 花硬币换一份额外站点配额。 */
async function handleCoinQuotaRedeem(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  try {
    const result = await redeemQuotaSlot(user.id);
    sendJson(res, 200, { ok: true, ...result });
  } catch (err) {
    if (err.code === 'COIN_SHORT') {
      sendJson(res, 402, { ok: false, message: err.message });
      return;
    }
    console.error('[coin-quota]', err);
    sendJson(res, 500, { ok: false, message: '服务器出错了，稍后再试' });
  }
}

async function handleSiteCommentsList(req, res, [username, name]) {
  const site = await siteHeaderOrRespond(res, username, name);
  if (!site) return;

  sendJson(res, 200, { ok: true, total: await countComments(site.id), comments: await listComments(site.id) });
}

async function handleSiteCommentAdd(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await siteHeaderOrRespond(res, username, name);
  if (!site || !activeSiteOrRespond(res, site)) return;

  const body = await readBody(req, res);
  if (!body) return;

  const content = String(body.content ?? '').trim();
  if (content === '') {
    sendJson(res, 400, { ok: false, message: '评论不能是空的' });
    return;
  }
  if (content.length > COMMENT_MAX) {
    sendJson(res, 400, { ok: false, message: `评论最多 ${COMMENT_MAX} 字` });
    return;
  }

  // 一级回复：被回复的评论必须存在且属于同一站点
  let replyTo = null;
  if (body.replyTo !== undefined && body.replyTo !== null) {
    const parent = await getComment(Number(body.replyTo));
    if (!parent || parent.site_id !== site.id) {
      sendJson(res, 400, { ok: false, message: '要回复的评论不存在' });
      return;
    }
    replyTo = parent.id;
  }

  const id = await addComment({ siteId: site.id, userId: user.id, replyTo, content });
  sendJson(res, 201, {
    ok: true,
    comment: {
      id,
      replyTo,
      content,
      createdAt: new Date().toISOString(),
      author: { id: user.id, name: user.username, username: user.username },
    },
    total: await countComments(site.id),
  });
}

/** 删评论：作者本人或管理员。删掉的评论若有回复，回复一并级联删除。 */
async function handleSiteCommentDelete(req, res, [username, name, id]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await siteHeaderOrRespond(res, username, name);
  if (!site) return;

  const comment = await getComment(Number(id));
  if (!comment || comment.site_id !== site.id) {
    sendJson(res, 404, { ok: false, message: '没有这条评论' });
    return;
  }
  if (comment.user_id !== user.id && !user.isAdmin) {
    sendJson(res, 403, { ok: false, message: '只能删除自己的评论' });
    return;
  }

  await deleteComment(comment.id);
  sendJson(res, 200, { ok: true, total: await countComments(site.id) });
}

/** 收藏夹名字：去空白后必须 1..FOLDER_NAME_MAX 字，不合法返回 null。 */
function normalizeFolderName(value) {
  const name = String(value ?? '').trim();
  if (!name || name.length > FOLDER_NAME_MAX) return null;
  return name;
}

async function handleSiteFavorite(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await siteHeaderOrRespond(res, username, name);
  if (!site || !activeSiteOrRespond(res, site)) return;

  const body = await readBody(req, res);
  if (!body) return;

  // 收藏夹用简单版：只存一个名字，不传就是「默认收藏夹」
  const folder = String(body.folder ?? '').trim() || '默认收藏夹';
  if (folder.length > FOLDER_NAME_MAX) {
    sendJson(res, 400, { ok: false, message: `收藏夹名字最多 ${FOLDER_NAME_MAX} 字` });
    return;
  }

  await favoriteSite(site.id, user.id, folder);
  sendJson(res, 200, {
    ok: true,
    favorited: true,
    folder,
    favorites: await countFavorites(site.id),
  });
}

async function handleSiteUnfavorite(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await siteHeaderOrRespond(res, username, name);
  if (!site) return;

  await unfavoriteSite(site.id, user.id);
  sendJson(res, 200, { ok: true, favorited: false, favorites: await countFavorites(site.id) });
}

/** 关注 / 取关一个用户（按用户 id）。不能关注自己。 */
async function handleUserFollow(req, res, [id]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const targetId = Number(id);
  if (targetId === user.id) {
    sendJson(res, 400, { ok: false, message: '不能关注自己' });
    return;
  }
  if (!(await findUserById(targetId))) {
    sendJson(res, 404, { ok: false, message: '没有这个用户' });
    return;
  }

  await followUser(user.id, targetId);
  sendJson(res, 200, { ok: true, following: true, followers: (await socialProfile(targetId)).followers });
}

async function handleUserUnfollow(req, res, [id]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const targetId = Number(id);
  if ((await unfollowUser(user.id, targetId)) === 0 && !(await findUserById(targetId))) {
    sendJson(res, 404, { ok: false, message: '没有这个用户' });
    return;
  }

  sendJson(res, 200, { ok: true, following: false, followers: (await socialProfile(targetId)).followers });
}

/** 粉丝数 / 关注数 / 我是否已关注。公开接口。 */
async function handleUserSocial(req, res, [id]) {
  const target = await findUserById(Number(id));
  if (!target) {
    sendJson(res, 404, { ok: false, message: '没有这个用户' });
    return;
  }

  const viewer = await currentUser(req);
  const profile = await socialProfile(target.id);
  sendJson(res, 200, {
    ok: true,
    followers: profile.followers,
    following: profile.following,
    isFollowing: await isFollowing(viewer?.id ?? null, target.id),
  });
}

/** 某用户的粉丝 / 关注列表。?type=followers|following，默认 followers。公开接口。 */
async function handleFollowList(req, res, [id]) {
  const target = await findUserById(Number(id));
  if (!target) {
    sendJson(res, 404, { ok: false, message: '没有这个用户' });
    return;
  }

  const url = new URL(req.url, 'http://localhost');
  const type = url.searchParams.get('type') === 'following' ? 'following' : 'followers';
  const viewer = await currentUser(req);
  const users = await listFollows(target.id, type, viewer?.id ?? null);
  sendJson(res, 200, { ok: true, type, users, limit: FOLLOW_LIST_LIMIT });
}

/** tag key -> 中文标签。 */
const tagLabelOf = (key) => SITE_TAGS.find((t) => t.key === key)?.label ?? '';

/** 社区发现流：公开上线站点 + 互动数字。?q= 模糊搜索，?tag= 标签筛选，?sort= 排序。 */
async function handleDiscover(req, res) {
  const viewer = await currentUser(req);
  const url = new URL(req.url, 'http://localhost');
  const q = String(url.searchParams.get('q') ?? '').slice(0, 50);
  const tagParam = String(url.searchParams.get('tag') ?? '');
  const tag = SITE_TAGS.some((t) => t.key === tagParam) ? tagParam : '';
  const sort = String(url.searchParams.get('sort') ?? '');

  const size = Math.min(50, Math.max(1, Number(url.searchParams.get('size')) || 10));
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);

  const { total, sites } = await discoverSites({ q, tag, sort, limit: size, offset: (page - 1) * size });

  sendJson(res, 200, {
    ok: true,
    total,
    page,
    size,
    pages: Math.max(1, Math.ceil(total / size)),
    sites: (await withViewerFlags(sites, viewer?.id)).map((s) => ({ ...s, tagLabel: tagLabelOf(s.tag) })),
  });
}

/** 收藏榜：公开接口，给首页侧栏用。 */
async function handleFavoriteRank(req, res) {
  sendJson(res, 200, { ok: true, sites: await favoriteRank(FAVORITE_RANK_LIMIT) });
}

// ---------------------------------------------------------------- 创作者主页（阶段 3）

/**
 * /qwq/:用户名 创作者公开主页。
 *
 * 没有另设 /u/:用户名：用户空间入口就是这一个地址，少一次跳转，
 * 也让「用户的所有东西都挂在 /qwq/<用户名> 下」这条规则没有例外。
 * 用户空间下恰好两段时是主页，三段时是站点（见 handleRequest 末尾）。
 */
async function handleUserPage(req, res) {
  await sendPage(res, 'user.html');
}

/** 创作者主页数据：资料 + 社交数字 + TA 的公开站点列表。 */
async function handleCreatorProfile(req, res, [username]) {
  const page = await creatorPage(username);
  if (!page) {
    sendJson(res, 404, { ok: false, message: '没有这个创作者' });
    return;
  }

  const viewer = await currentUser(req);
  sendJson(res, 200, {
    ok: true,
    user: page.user,
    stats: page.stats,
    isFollowing: await isFollowing(viewer?.id ?? null, page.user.id),
    isOwn: viewer?.id === page.user.id,
    sites: (await withViewerFlags(page.sites, viewer?.id)).map((s) => ({
      ...s,
      tagLabel: tagLabelOf(s.tag),
      // 卡片上的作者区、访问 / 编辑 / 删除按钮都要靠这个拼地址
      author: { id: page.user.id, name: page.user.username, username: page.user.username },
    })),
  });
}

// ---------------------------------------------------------------- 观看包装页与通知（阶段 4）

/** /view/:站名 观看包装页：平台导航条 + iframe 嵌用户站点 + 评论区。 */
async function handleViewPage(req, res) {
  await sendPage(res, 'view.html');
}

/** 通知列表页。 */
async function handleNotificationsPage(req, res) {
  await sendPage(res, 'notifications.html');
}

/** 我的收藏页。 */
async function handleFavoritesPage(req, res) {
  if (!(await currentUser(req))) {
    sendLoginRedirect(req, res);
    return;
  }
  await sendPage(res, 'favorites.html');
}

/** 浏览历史页。 */
async function handleHistoryPage(req, res) {
  if (!(await currentUser(req))) {
    sendLoginRedirect(req, res);
    return;
  }
  await sendPage(res, 'history.html');
}

/** 私信页。 */
async function handleMessagesPage(req, res) {
  if (!(await currentUser(req))) {
    sendLoginRedirect(req, res);
    return;
  }
  await sendPage(res, 'messages.html');
}

/** 通知列表：谁赞 / 评 / 藏 / 关注了我。
 *  这个接口同时把已读游标推到本批最新一条，所以「打开通知页」就等于读过这批。 */
async function handleNotificationsList(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  sendJson(res, 200, {
    ok: true,
    items: await listNotifications(user.id),
  });
}

/** 标记通知已读：把已读时间戳推进到当前时刻。 */
async function handleNotificationsSeen(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  await markNotificationsSeen(user.id);
  sendJson(res, 200, { ok: true });
}

// ---------------------------------------------------------------- 浏览历史 / 收藏夹 / 用户搜索 / 私信

/** 列表统一补 tagLabel。 */
const withTagLabel = (sites) => sites.map((s) => ({ ...s, tagLabel: tagLabelOf(s.tag) }));

/** 我的浏览历史列表。 */
async function handleHistoryList(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  sendJson(res, 200, { ok: true, sites: withTagLabel(await listHistory(user.id)) });
}

/** 记录浏览历史（观看页打开时调用）。body: { username, site } */
async function handleHistoryRecord(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const body = await readBody(req, res);
  if (!body) return;

  const site = await findSiteHeaderByUsername(String(body.username ?? ''), String(body.site ?? ''));
  if (!site) {
    sendJson(res, 404, { ok: false, message: '没有这个站点' });
    return;
  }

  await recordView(user.id, site.id);
  sendJson(res, 200, { ok: true });
}

/** 删除单条浏览历史（/api/history/:用户名/:站名）。 */
async function handleHistoryDelete(req, res, [username, name]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const site = await findSiteHeaderByUsername(username, name);
  if (site) await removeHistory(user.id, site.id);
  sendJson(res, 200, { ok: true });
}

/** 清空浏览历史。 */
async function handleHistoryClear(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  await clearHistory(user.id);
  sendJson(res, 200, { ok: true });
}

/** 我的收藏列表（平铺，前端按收藏夹分组）。 */
async function handleFavoritesList(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  sendJson(res, 200, {
    ok: true,
    sites: withTagLabel(await withViewerFlags(await listFavorites(user.id), user.id)),
    folders: await listFavoriteFolders(user.id),
  });
}

/** 收藏夹清单（我的收藏页左侧分类、观看页收藏选择器共用）。 */
async function handleFavoriteFolders(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  sendJson(res, 200, { ok: true, folders: await listFavoriteFolders(user.id) });
}

/** 新建收藏夹。 */
async function handleFavoriteFolderCreate(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const body = await readBody(req, res);
  if (!body) return;

  const name = normalizeFolderName(body.name);
  if (!name) {
    sendJson(res, 400, { ok: false, message: `收藏夹名字不能为空，最多 ${FOLDER_NAME_MAX} 字` });
    return;
  }
  if (await favoriteFolderExists(user.id, name)) {
    sendJson(res, 409, { ok: false, message: '已经有同名收藏夹了' });
    return;
  }

  await createFavoriteFolder(user.id, name);
  sendJson(res, 200, { ok: true, name, folders: await listFavoriteFolders(user.id) });
}

/** 重命名收藏夹：夹子名和夹内收藏一起改。 */
async function handleFavoriteFolderRename(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const body = await readBody(req, res);
  if (!body) return;

  const from = normalizeFolderName(body.from);
  const to = normalizeFolderName(body.to);
  if (!from || !to) {
    sendJson(res, 400, { ok: false, message: `收藏夹名字不能为空，最多 ${FOLDER_NAME_MAX} 字` });
    return;
  }
  if (from === to) {
    sendJson(res, 200, { ok: true, name: to, folders: await listFavoriteFolders(user.id) });
    return;
  }
  if (!(await favoriteFolderExists(user.id, from))) {
    sendJson(res, 404, { ok: false, message: '没有这个收藏夹' });
    return;
  }
  if (await favoriteFolderExists(user.id, to)) {
    sendJson(res, 409, { ok: false, message: '已经有同名收藏夹了' });
    return;
  }

  await renameFavoriteFolder(user.id, from, to);
  sendJson(res, 200, { ok: true, name: to, folders: await listFavoriteFolders(user.id) });
}

/** 删除收藏夹：只允许删空夹子，且至少保留一个。 */
async function handleFavoriteFolderDelete(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const body = await readBody(req, res);
  if (!body) return;

  const name = normalizeFolderName(body.name);
  if (!name) {
    sendJson(res, 400, { ok: false, message: '收藏夹名字不能为空' });
    return;
  }

  const folders = await listFavoriteFolders(user.id);
  const target = folders.find((f) => f.name === name);
  if (!target) {
    sendJson(res, 404, { ok: false, message: '没有这个收藏夹' });
    return;
  }
  if (target.count > 0) {
    sendJson(res, 400, { ok: false, message: '收藏夹里还有页面，先移走或取消收藏再删' });
    return;
  }
  if (folders.length <= 1) {
    sendJson(res, 400, { ok: false, message: '至少保留一个收藏夹' });
    return;
  }

  await deleteFavoriteFolder(user.id, name);
  sendJson(res, 200, { ok: true, folders: await listFavoriteFolders(user.id) });
}

/** 批量操作：把选中的收藏移到某个收藏夹（不存在就建），或批量取消收藏。 */
async function handleFavoritesBatch(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const body = await readBody(req, res);
  if (!body) return;

  const action = String(body.action ?? '');
  const names = Array.isArray(body.sites) ? body.sites.map((n) => String(n)).slice(0, 200) : [];
  if (!names.length) {
    sendJson(res, 400, { ok: false, message: '先选中要操作的页面' });
    return;
  }

  const siteIds = await favoriteSiteIds(user.id, names);
  if (!siteIds.length) {
    sendJson(res, 404, { ok: false, message: '选中的页面已经不在收藏里了' });
    return;
  }

  if (action === 'move') {
    const folder = normalizeFolderName(body.folder);
    if (!folder) {
      sendJson(res, 400, { ok: false, message: `收藏夹名字不能为空，最多 ${FOLDER_NAME_MAX} 字` });
      return;
    }
    if (!(await favoriteFolderExists(user.id, folder))) await createFavoriteFolder(user.id, folder);
    const moved = await moveFavorites(user.id, siteIds, folder);
    sendJson(res, 200, {
      ok: true,
      moved,
      folder,
      sites: withTagLabel(await listFavorites(user.id)),
      folders: await listFavoriteFolders(user.id),
    });
    return;
  }

  if (action === 'remove') {
    const removed = await removeFavorites(user.id, siteIds);
    sendJson(res, 200, {
      ok: true,
      removed,
      sites: withTagLabel(await listFavorites(user.id)),
      folders: await listFavoriteFolders(user.id),
    });
    return;
  }

  sendJson(res, 400, { ok: false, message: '不认识的批量操作' });
}

/** 用户搜索（搜索下拉的「用户」分区用）。 */
async function handleUserSearch(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const q = String(url.searchParams.get('q') ?? '').slice(0, 50);
  sendJson(res, 200, { ok: true, users: await searchUsers(q) });
}

/** 私信会话列表。 */
async function handleConversations(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  sendJson(res, 200, { ok: true, conversations: await listConversations(user.id) });
}

/** 与某人的消息往来，顺手把对方发来的标为已读。 */
async function handleMessagesWith(req, res, [id]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const otherId = Number(id);
  if (otherId === user.id) {
    sendJson(res, 400, { ok: false, message: '不能和自己私信' });
    return;
  }
  const other = await findUserById(otherId);
  if (!other) {
    sendJson(res, 404, { ok: false, message: '没有这个用户' });
    return;
  }

  const messages = await listMessagesWith(user.id, otherId);
  await markConversationRead(user.id, otherId);
  sendJson(res, 200, {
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
async function handleMessageSend(req, res, [id]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const otherId = Number(id);
  if (otherId === user.id) {
    sendJson(res, 400, { ok: false, message: '不能和自己私信' });
    return;
  }
  const other = await findUserById(otherId);
  if (!other) {
    sendJson(res, 404, { ok: false, message: '没有这个用户' });
    return;
  }
  if (other.status !== 'active') {
    sendJson(res, 403, { ok: false, message: '对方账号当前不可用' });
    return;
  }

  const body = await readBody(req, res);
  if (!body) return;

  const content = String(body.content ?? '').trim();
  if (content === '') {
    sendJson(res, 400, { ok: false, message: '私信不能是空的' });
    return;
  }
  if (content.length > COMMENT_MAX) {
    sendJson(res, 400, { ok: false, message: `私信最多 ${COMMENT_MAX} 字` });
    return;
  }

  const mid = await sendMessage(user.id, otherId, content);
  sendJson(res, 201, { ok: true, id: mid, at: new Date().toISOString() });
}

// ---------------------------------------------------------------- MCP

/**
 * MCP 的 HTTP 入口。协议本身在 lib/mcp/server.js 里，这里只做路由。
 * 密钥走 Authorization: Bearer / ?key= / /mcp/<key> 三选一，与登录 Cookie 无关。
 */
async function handleMcpPost(req, res) {
  await handleMcp(req, res, '');
}

async function handleMcpPostWithKey(req, res, [key]) {
  await handleMcp(req, res, key);
}

/** 密钥管理：走登录态，和 MCP 运行时那条 API key 路径互不相交。 */
async function handleMcpTokenList(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  sendJson(res, 200, { ok: true, tokens: await listMcpTokens(user.id) });
}

async function handleMcpTokenCreate(req, res) {
  const user = await requireLogin(req, res);
  if (!user) return;

  const body = await readBody(req, res);
  if (!body) return;

  try {
    const { token, record } = await createMcpToken(user.id, body.label);
    // 明文只在这里出现一次，库里存的是 sha256
    sendJson(res, 201, { ok: true, token, record });
  } catch (err) {
    if (err.code === 'BAD_LABEL') {
      sendJson(res, 400, { ok: false, message: err.message });
      return;
    }
    if (err.code === 'TOO_MANY_TOKENS') {
      sendJson(res, 409, { ok: false, message: err.message });
      return;
    }
    throw err;
  }
}

async function handleMcpTokenRevoke(req, res, [id]) {
  const user = await requireLogin(req, res);
  if (!user) return;

  if (await revokeMcpToken(user.id, id) === 0) {
    sendJson(res, 404, { ok: false, message: '没有这把密钥' });
    return;
  }

  sendJson(res, 200, { ok: true, id: Number(id) });
}

// ---------------------------------------------------------------- 管理接口

/** 后台两张表共用的分页尺寸：默认每页 10 条。 */
const ADMIN_PAGE_SIZE = 10;

/**
 * 从 ?page / ?size / ?q 里读出分页参数。
 * q 是搜索词：纯数字按 ID 精确匹配，其它按用户名模糊匹配（口径在 lib 的查询里）。
 */
function adminPageParams(url) {
  const size = Math.min(100, Math.max(1, Number(url.searchParams.get('size')) || ADMIN_PAGE_SIZE));
  const q = String(url.searchParams.get('q') ?? '').trim().slice(0, 50);
  return { size, q };
}

/** 按 total/size 把越界的 page 钳回合法范围，并算出页数。 */
function clampAdminPage(rawPage, total, size) {
  const pages = Math.max(1, Math.ceil(total / size));
  // 越界钳到边界：删掉最后一条后停在末尾那页不会看到空白表
  const page = Math.min(pages, Math.max(1, Number(rawPage) || 1));
  return { page, pages };
}

async function handleAdminUsers(req, res) {
  if (!(await requireAdmin(req, res))) return;

  const url = new URL(req.url, 'http://internal');
  const { size, q } = adminPageParams(url);
  const total = await countUsersMatching(q);
  const { page, pages } = clampAdminPage(url.searchParams.get('page'), total, size);

  sendJson(res, 200, {
    ok: true,
    total,
    page,
    size,
    pages,
    q,
    users: (await listUsers({ limit: size, offset: (page - 1) * size, q })).map(publicUser),
  });
}

async function handleAdminUserStatus(req, res, [id]) {
  const admin = await requireAdmin(req, res);
  if (!admin) return;

  const targetId = Number(id);
  if (targetId === admin.id) {
    sendJson(res, 400, { ok: false, message: '不能封禁自己' });
    return;
  }

  const body = await readBody(req, res);
  if (!body) return;

  const status = body.status === 'banned' ? 'banned' : 'active';
  const changes = await setUserStatus(targetId, status);

  if (changes === 0) {
    sendJson(res, 404, { ok: false, message: '没有这个用户' });
    return;
  }

  sendJson(res, 200, { ok: true, id: targetId, status });
}

async function handleAdminSites(req, res) {
  if (!(await requireAdmin(req, res))) return;

  const url = new URL(req.url, 'http://internal');
  const { size, q } = adminPageParams(url);
  const total = await countAllSites(q);
  const { page, pages } = clampAdminPage(url.searchParams.get('page'), total, size);

  sendJson(res, 200, {
    ok: true,
    total,
    page,
    size,
    pages,
    q,
    sites: await listAllSites({ limit: size, offset: (page - 1) * size, q }),
  });
}

async function handleAdminSiteStatus(req, res, [id]) {
  if (!(await requireAdmin(req, res))) return;

  const body = await readBody(req, res);
  if (!body) return;

  const status = body.status === 'offline' ? 'offline' : 'active';
  const changes = await setSiteStatus(Number(id), status);

  if (changes === 0) {
    sendJson(res, 404, { ok: false, message: '没有这个页面' });
    return;
  }

  sendJson(res, 200, { ok: true, id: Number(id), status });
}

async function handleAdminDeleteSite(req, res, [id]) {
  if (!(await requireAdmin(req, res))) return;

  const changes = await deleteSite(Number(id));
  if (changes === 0) {
    sendJson(res, 404, { ok: false, message: '没有这个页面' });
    return;
  }

  sendJson(res, 200, { ok: true, id: Number(id) });
}

// ---------------------------------------------------------------- 后台：模型配置

/** 模型 id 规则：小写字母开头，字母数字和 - . _，最长 64。会话表存的就是它。 */
const MODEL_ID_RE = /^[a-z][a-z0-9._-]{0,63}$/;

/** GET /api/admin/models：全部模型（含停用的）+ 加密能力状态。 */
async function handleAdminModels(req, res) {
  if (!(await requireAdmin(req, res))) return;

  const models = await adminModelList();
  // 顺带把「几个会话在用」带出来：管理员删之前心里有数
  const withUsage = await Promise.all(
    models.map(async (m) => ({ ...m, threadCount: await countThreadsUsingModel(m.id) })),
  );

  sendJson(res, 200, {
    ok: true,
    models: withUsage,
    // 没配 MODEL_SECRET 时后台存不了 key，前端据此禁掉「保存」并给出提示
    canEncrypt: canEncrypt(),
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
async function handleAdminModelSave(req, res) {
  if (!(await requireAdmin(req, res))) return;

  const url = new URL(req.url, 'http://internal');
  const body = await readBody(req, res);
  if (!body) return;

  // 路径里带 id 就是编辑，否则从请求体取（新建）
  const id = String(url.searchParams.get('id') ?? body.id ?? '').trim();
  if (!MODEL_ID_RE.test(id)) {
    sendJson(res, 400, {
      ok: false,
      message: '模型 ID 只能用小写字母开头，包含字母、数字和 - . _，最长 64 位',
    });
    return;
  }

  const label = String(body.label ?? '').trim().slice(0, 80);
  if (!label) {
    sendJson(res, 400, { ok: false, message: '显示名称不能为空' });
    return;
  }

  const baseURL = String(body.baseURL ?? '').trim().slice(0, 500);
  if (!baseURL) {
    sendJson(res, 400, { ok: false, message: 'API 地址不能为空' });
    return;
  }
  if (!/^https?:\/\//i.test(baseURL)) {
    sendJson(res, 400, { ok: false, message: 'API 地址要以 http:// 或 https:// 开头' });
    return;
  }

  const api = String(body.api ?? 'openai-completions').trim();
  if (api !== 'openai-completions') {
    sendJson(res, 400, { ok: false, message: '目前只支持 OpenAI Chat Completions 协议' });
    return;
  }

  // 模型 id 不给就沿用配置 id（绝大多数情况两者相同）
  const modelName = String(body.model ?? '').trim().slice(0, 120) || id;

  // 传了非空 key 但服务端没有主密钥 → 提前拦住，别等到写库时才炸
  const hasNewKey = typeof body.apiKey === 'string' && body.apiKey.trim() !== '';
  if (hasNewKey && !canEncrypt()) {
    sendJson(res, 400, {
      ok: false,
      message: '服务器没有配置 MODEL_SECRET，无法加密保存 API Key。请联系运维在环境变量里加一行再试。',
      code: 'NO_SECRET',
    });
    return;
  }

  try {
    await upsertModel({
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
      sendJson(res, 400, { ok: false, message: err.message, code: 'NO_SECRET' });
      return;
    }
    console.error('[admin-model-save]', err);
    sendJson(res, 500, { ok: false, message: '保存失败了，稍后再试' });
    return;
  }

  sendJson(res, 200, { ok: true, id });
}

/** PUT /api/admin/models/:id/enabled：启用 / 停用。 */
async function handleAdminModelToggle(req, res, [id]) {
  if (!(await requireAdmin(req, res))) return;

  const body = await readBody(req, res);
  if (!body) return;

  const cfg = resolveModel(decodeURIComponent(id));
  if (!cfg) {
    sendJson(res, 404, { ok: false, message: '没有这个模型' });
    return;
  }

  await upsertModel({ ...cfg, enabled: Boolean(body.enabled) });
  sendJson(res, 200, { ok: true, id: cfg.id, enabled: Boolean(body.enabled) });
}

/** PUT /api/admin/models/:id/default：设为默认模型（全局唯一）。 */
async function handleAdminModelSetDefault(req, res, [id]) {
  if (!(await requireAdmin(req, res))) return;

  const clean = decodeURIComponent(id);
  if (!resolveModel(clean)) {
    sendJson(res, 404, { ok: false, message: '没有这个模型' });
    return;
  }

  await setDefaultModel(clean);
  sendJson(res, 200, { ok: true, defaultModel: clean });
}

/** PUT /api/admin/models/:id/compact：设为压缩专用模型（全局唯一，null 表示跟随默认）。 */
async function handleAdminModelSetCompact(req, res, [id]) {
  if (!(await requireAdmin(req, res))) return;

  const clean = decodeURIComponent(id);
  if (clean && !resolveModel(clean)) {
    sendJson(res, 404, { ok: false, message: '没有这个模型' });
    return;
  }

  await setCompactModel(clean || null);
  sendJson(res, 200, { ok: true, compactModel: compactModelId() });
}

/** DELETE /api/admin/models/:id：删掉一个模型。正在用它的会话会在下次发消息时报错。 */
async function handleAdminModelDelete(req, res, [id]) {
  if (!(await requireAdmin(req, res))) return;

  const clean = decodeURIComponent(id);
  const wasDefault = defaultModelId() === clean;
  const usedBy = await countThreadsUsingModel(clean);

  const changes = await deleteModel(clean);
  if (changes === 0) {
    sendJson(res, 404, { ok: false, message: '没有这个模型' });
    return;
  }

  // 删掉的是默认模型：自动把默认位挪给剩下的第一个可用模型，
  // 否则新会话会落到「没有默认模型」的状态，用户一进来就报错
  let newDefault = null;
  if (wasDefault) {
    const next = allModels().find((m) => m.enabled && isModelReady(m.id)) ?? allModels().find((m) => m.enabled);
    if (next) {
      await setDefaultModel(next.id);
      newDefault = next.id;
    }
  }

  sendJson(res, 200, { ok: true, id: clean, usedBy, newDefault });
}

// ---------------------------------------------------------------- 首页轮播位

/** 首页轮播数据：公开接口，只回启用中且站点在线的。 */
async function handleBannersPublic(req, res) {
  sendJson(res, 200, { ok: true, banners: await listPublicBanners() });
}

/** 后台：全部轮播位（含停用），连同可选的站点清单一起给，方便下拉选。 */
async function handleAdminBanners(req, res) {
  if (!(await requireAdmin(req, res))) return;

  sendJson(res, 200, {
    ok: true,
    max: MAX_BANNERS,
    banners: await listAllBanners(),
    // 可选的站点：只列在线的，按作者名+站名排，下拉里好找
    sites: (await listAllSites({ limit: 500 }))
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
function parseBannerBody(body) {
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

async function handleAdminBannerCreate(req, res) {
  if (!(await requireAdmin(req, res))) return;

  const body = await readBody(req, res);
  if (!body) return;

  const parsed = parseBannerBody(body);
  if (parsed.error) {
    sendJson(res, 400, { ok: false, message: parsed.error });
    return;
  }
  if (!(await findSiteHeaderById(parsed.value.siteId))) {
    sendJson(res, 404, { ok: false, message: '没有这个页面' });
    return;
  }

  try {
    const banner = await createBanner(parsed.value);
    sendJson(res, 201, { ok: true, banner });
  } catch (err) {
    if (err.code === 'TOO_MANY_BANNERS') {
      sendJson(res, 409, { ok: false, message: err.message });
      return;
    }
    throw err;
  }
}

async function handleAdminBannerUpdate(req, res, [id]) {
  if (!(await requireAdmin(req, res))) return;

  const body = await readBody(req, res);
  if (!body) return;

  const parsed = parseBannerBody(body);
  if (parsed.error) {
    sendJson(res, 400, { ok: false, message: parsed.error });
    return;
  }
  if (!(await findSiteHeaderById(parsed.value.siteId))) {
    sendJson(res, 404, { ok: false, message: '没有这个页面' });
    return;
  }

  const changes = await updateBanner(Number(id), parsed.value);
  if (changes === 0) {
    sendJson(res, 404, { ok: false, message: '没有这个轮播位' });
    return;
  }

  sendJson(res, 200, { ok: true, banner: await findBannerById(Number(id)) });
}

async function handleAdminBannerDelete(req, res, [id]) {
  if (!(await requireAdmin(req, res))) return;

  if (await deleteBanner(Number(id)) === 0) {
    sendJson(res, 404, { ok: false, message: '没有这个轮播位' });
    return;
  }

  sendJson(res, 200, { ok: true, id: Number(id) });
}

// ---------------------------------------------------------------- 后台：用户 / 站点

function serveSiteFile(req, res, filePath, content) {
  const ext = path.extname(filePath).toLowerCase();
  // html / svg / xml 都是可以带脚本的文档类型，必须一起关进沙箱
  const isDoc = ext === '.html' || ext === '.htm' || ext === '.svg' || ext === '.xml';

  const headers = {
    'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    // HTML 入口保持 no-cache（随时能拿到最新版本，且体积小）；
    // 其余静态资源（css/js/图片/字体/svg/json）给 1 小时浏览器缓存：
    // 翻页、回访、多看几个封面时不再重复下载，是"封面慢"的主要缓解手段。
    'Cache-Control': (ext === '.html' || ext === '.htm') ? 'no-cache' : 'public, max-age=3600',
    // 宣告支持 Range：视频/音频拖进度条走 206，不会每次整包重下
    'Accept-Ranges': 'bytes',
    // 沙箱 CSP 下页面是 opaque origin，字体等子资源请求属跨域，必须带 CORS 头才不报 ERR_FAILED
    'Access-Control-Allow-Origin': '*',
    ...(isDoc ? { 'Content-Security-Policy': SANDBOX_CSP } : {}),
  };

  // 解析单段 Range（bytes=start-end / bytes=start- / bytes=-suffix）。
  // 多段（含逗号）不支持，按无 Range 处理回整包 200。
  let start = 0;
  let end = content.length - 1;
  const range = req.headers.range;
  const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
  if (m && (m[1] !== '' || m[2] !== '')) {
    if (m[1] === '') {
      // 尾段：bytes=-N，取末尾 N 字节
      const suffix = Number(m[2]);
      start = Math.max(0, content.length - suffix);
      end = content.length - 1;
    } else {
      start = Number(m[1]);
      end = m[2] === '' ? content.length - 1 : Number(m[2]);
    }

    if (start >= content.length || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${content.length}` });
      res.end();
      return;
    }
    if (end >= content.length) end = content.length - 1;

    res.writeHead(206, {
      ...headers,
      'Content-Range': `bytes ${start}-${end}/${content.length}`,
      'Content-Length': end - start + 1,
    });
    res.end(content.subarray(start, end + 1));
    return;
  }

  sendWithGzip(req, res, 200, headers, content, ext);
}

/**
 * 入口页识别：index.html → index.htm → default.html → 路径最浅的 html → 兜底 index.html。
 * 没带根 index.html 的模板包（如整包源码，首页散在子目录里）靠它落位；
 * 一次 listSiteFiles 把整站路径拉出来挑，不逐个试读 BLOB。
 */
async function pickEntryPath(siteId) {
  const files = await listSiteFiles(siteId);
  const names = new Set(files.map((f) => f.path));
  for (const c of ['index.html', 'index.htm', 'default.html']) {
    if (names.has(c)) return c;
  }

  let best = null;
  for (const f of files) {
    if (!/\.html?$/i.test(f.path)) continue;
    const depth = f.path.split('/').length;
    if (!best || depth < best.depth || (depth === best.depth && f.path < best.path)) {
      best = { path: f.path, depth };
    }
  }
  return best ? best.path : 'index.html';
}

/**
 * 版本预览：把「第 N 版」当作一个静态站来服务。
 *
 * 路径形如 /<前缀>/<用户名>/<站名>/@<seq>/<文件>。
 * 用路径段而不是查询参数，是因为站内相对链接会自动继承 @<seq> 前缀 ——
 * 否则预览第 2 版时，里面的 css/style.css 仍会取到最新版，样式对不上。
 *
 * 只对作者开放（草稿更是如此），其余一律 404。
 */
async function serveVersionFile(req, res, site, seq, rest, isDraft) {
  if ((await isSiteOwner(req, site)) === false) {
    sendHtml(res, 404, messagePage('404', '没有找到这个页面。'));
    return;
  }
  // 已下线的站连作者也不给看版本预览
  if (site.status !== 'active' && !isDraft) {
    sendHtml(res, 451, messagePage('已下线', '这个页面已被管理员下线。'));
    return;
  }

  const isRoot = !rest || rest === '/';
  const rel = isRoot ? '' : rest.slice(1).replace(/^\/+/, '');

  let files;
  try {
    files = await resolveVersion(site.id, seq);
  } catch {
    sendHtml(res, 404, messagePage('404', `没有第 ${seq} 版这个版本。`));
    return;
  }

  // 根路径要落位到那一版的入口页（和实时预览同一套规则）
  if (isRoot) {
    const entry = pickEntryFromList([...files.keys()]);
    if (entry !== 'index.html' || !files.has(entry)) {
      // 入口在子目录时跳过去，保持相对路径正确
      sendRedirect(res, `/@${seq}/${entry}`);
      return;
    }
    const body = files.get('index.html');
    serveSiteFile(req, res, 'index.html', body);
    return;
  }

  const body = files.get(rel);
  if (!body) {
    sendHtml(res, 404, messagePage('404', `第 ${seq} 版里没有这个文件：${rel}`));
    return;
  }
  serveSiteFile(req, res, rel, body);
}

/**
 * 入口页挑选（只在给定文件列表上算，不查库）。
 * 规则和 pickEntryPath 一致：index.html → index.htm → default.html → 最浅的 html。
 */
function pickEntryFromList(paths) {
  const lower = new Map(paths.map((p) => [p.toLowerCase(), p]));
  for (const name of ['index.html', 'index.htm', 'default.html']) {
    if (lower.has(name)) return lower.get(name);
  }
  let best = null;
  for (const p of paths) {
    if (!/\.html?$/i.test(p)) continue;
    const depth = p.split('/').length;
    if (!best || depth < best.depth || (depth === best.depth && p < best.path)) {
      best = { path: p, depth };
    }
  }
  return best ? best.path : 'index.html';
}

async function handleSite(req, res, [username, name, rest = '']) {
  const site = await findSiteHeaderByUsername(username, name);

  if (!site) {
    sendHtml(res, 404, messagePage('404', `没有找到 /${username}/${name} 这个页面。`));
    return;
  }
  const isDraft = site.status === 'draft';

  // 版本预览：/qwq/<用户名>/<站名>/@<seq>/... 用路径而不是 ?v=N，
  // 这样站内的相对链接（css/style.css、../about.html）会自然带上 @<seq> 前缀，
  // 预览任意一版时它的样式和图片也都能正确取到。
  const versionMatch = /^\/@(\d+)(\/.*)?$/.exec(rest);
  if (versionMatch) {
    await serveVersionFile(req, res, site, Number(versionMatch[1]), versionMatch[2] || '/', isDraft);
    return;
  }

  if (site.status !== 'active') {
    // 451 只留给被管理员下线的站；草稿对外「根本不存在」
    if (!isDraft) {
      sendHtml(res, 451, messagePage('已下线', '这个页面已被管理员下线。'));
      return;
    }

    // 草稿只有作者本人（带自己的登录态）能看：工作区预览、封面都靠这条通道；
    // 对其他人一律当成「不存在」，别让草稿地址泄露出去。
    //
    // 但「作者」只能靠登录 Cookie 认，而站点是在沙箱 iframe 里跑的：沙箱文档的源
    // 是不透明的，它发出的请求（css / js / 图片 / 字体，以及站内跳转）会被算成跨站，
    // 浏览器按 SameSite=Lax 根本不会带 Cookie（实测 Sec-Fetch-Site: cross-site）。
    // 之前这里对每个请求都校验归属，导致草稿的每张 css / js / 图片都拿到 404，
    // 再被 ORB 拦成 ERR_BLOCKED_BY_ORB —— 用户看到的就是「样式和图片全没了」。
    //
    // 所以只在「有人直接拿地址访问这个草稿」时校验：顶层文档请求（地址栏 / 打开草稿）。
    // iframe 里的一切放行，子页面也才能正常点开；草稿站名是随机生成的（page-xxxxxxxx），
    // 外人本来就猜不到。
    const dest = req.headers['sec-fetch-dest'];
    const directOpen = dest === 'document' || (dest === undefined && (rest === '' || rest === '/'));
    if (directOpen && (await isSiteOwner(req, site)) === false) {
      sendHtml(res, 404, messagePage('404', `没有找到 /${username}/${name} 这个页面。`));
      return;
    }
  }

  // 让浏览器的最终 URL 与入口文件所在目录一致，相对 CSS/JS/图片才能正确解析。
  // 根目录入口需要结尾斜杠；子目录入口直接跳到真实文件路径。
  const url = new URL(req.url, 'http://internal');
  const isRoot = !rest || rest === '/';
  const entryPath = isRoot ? await pickEntryPath(site.id) : null;
  const filePath = isRoot ? entryPath : rest.slice(1);
  if (isRoot && (!url.pathname.endsWith('/') || filePath.includes('/'))) {
    // 子目录入口要跳到「/前缀/用户名/站名/实际入口路径」，别把站点那一段弄丢
    const target = filePath.includes('/')
      ? `/${USER_SPACE_PREFIX}/${username}/${name}/${filePath}`
      : `/${USER_SPACE_PREFIX}/${username}/${name}/`;
    sendRedirect(res, target + url.search);
    return;
  }

  // 子目录入口经过重定向后是文件 URL，直接访问或刷新它仍算一次浏览。
  // 非根请求也要把入口找回来（isRoot 分支里已经算过，不重复查库）。
  const isEntryRequest = isRoot
    || (/\.html?$/i.test(filePath) && filePath === await pickEntryPath(site.id));

  // 广场迷你封面专用（?mpcover=1）：给入口 HTML 注入滚动代理脚本，
  // 父页面才能 postMessage 驱动内部下翻；/view/ 等直接访问不带参，不受影响
  const forCover = isEntryRequest && url.searchParams.get('mpcover') === '1';

  const content = await getSiteFile(site.id, filePath);
  if (content) {
    // 浏览量简单版：只有入口页 +1，站内 css / js 等子资源不算；草稿不算浏览
    if (isEntryRequest && !isDraft) await incrementViews(site.id);
    serveSiteFile(req, res, filePath, forCover && /\.html?$/i.test(filePath) ? injectPeekProxy(content) : content);
    return;
  }

  // 老的「单 HTML 文件」站点：内容存在 sites.html 里，只兜入口页
  if (isRoot) {
    const legacy = await findSiteByUsername(username, name);
    if (legacy && legacy.html && legacy.html.trim() !== '') {
      if (!isDraft) await incrementViews(site.id);
      sendHtml(res, 200, forCover ? injectPeekProxy(legacy.html) : legacy.html, {
        'Content-Security-Policy': SANDBOX_CSP,
        'Cache-Control': 'no-cache',
      });
      return;
    }
  }

  sendHtml(res, 404, messagePage('404', `站点里没有这个文件：${filePath}`));
}

// ---------------------------------------------------------------- 路由表

// 用户空间前缀来自配置，路由用字符串拼出来，避免两处各写一遍 qwq
const P = USER_SPACE_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const ROUTES = [
  ['GET', /^\/$/, handleRoot],
  ['GET', /^\/upload$/, handleUploadPage],
  ['GET', new RegExp(`^\\/view\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/?$`), handleViewPage],
  ['GET', /^\/notifications$/, handleNotificationsPage],
  ['GET', /^\/favorites$/, handleFavoritesPage],
  ['GET', /^\/history$/, handleHistoryPage],
  ['GET', /^\/messages$/, handleMessagesPage],
  ['GET', /^\/login$/, handleLoginPage],
  ['GET', /^\/account$/, handleAccountPage],
  ['GET', /^\/sites$/, handleSitesPage],
  ['GET', /^\/new$/, handleStudioNewPage],
  ['GET', /^\/workspace\/([a-z0-9-]+)$/, handleWorkspacePage],
  ['GET', /^\/edit\/([a-z0-9-]+)$/, handleSiteEditPage],
  ['GET', /^\/admin$/, handleAdminPage],
  ['GET', /^\/settings$/, handleSettingsPage],
  ['GET', /^\/forgot$/, handleForgotPage],
  ['GET', /^\/_assets\/([a-zA-Z0-9._-]+)$/, handleAsset],

  ['GET', /^\/api\/me$/, handleMe],
  ['GET', /^\/api\/discover$/, handleDiscover],
  ['GET', /^\/api\/rank\/favorites$/, handleFavoriteRank],
  ['GET', /^\/api\/banners$/, handleBannersPublic],
  ['GET', new RegExp(`^\\/api\\/u\\/([a-z0-9-]+)\\/profile$`), handleCreatorProfile],
  ['GET', /^\/api\/notifications$/, handleNotificationsList],
  ['POST', /^\/api\/notifications\/seen$/, handleNotificationsSeen],
  ['POST', /^\/api\/auth\/register$/, handleRegister],
  ['POST', /^\/api\/auth\/login$/, handleLogin],
  ['POST', /^\/api\/auth\/logout$/, handleLogout],
  ['POST', /^\/api\/auth\/send-code$/, handleSendCode],
  ['POST', /^\/api\/auth\/password$/, handleChangePassword],
  ['POST', /^\/api\/auth\/forgot-password$/, handleForgotPassword],
  ['POST', /^\/api\/auth\/reset-password$/, handleResetPassword],

  ['POST', /^\/api\/account\/username$/, handleAccountUsername],
  ['POST', /^\/api\/account\/password$/, handleAccountPassword],
  ['POST', /^\/api\/account\/bio$/, handleAccountBio],
  ['POST', /^\/api\/account\/delete$/, handleAccountDelete],

  ['GET', /^\/api\/sites$/, handleMySites],
  ['POST', /^\/api\/upload$/, handleUpload],
  ['POST', /^\/api\/studio\/drafts$/, handleStudioDraftCreate],
  // 管理接口也带用户名：站名只在作者名下唯一，光凭站名定位不了
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)$`), handleSiteDetail],
  ['PUT', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)$`), handleSiteSaveHtml],
  ['PUT', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/meta$`), handleSiteSaveMeta],
  ['DELETE', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)$`), handleSiteDelete],
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/files$`), handleSiteFilesList],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/files$`), handleSiteFileUpload],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/zip$`), handleSiteZipUpload],
  // 多文件上传：先开草稿 → 逐个文件写 → 最后 publish 一次性上线（跨请求没有事务，
  // 只能靠 status 把「未传完的站」挡在对外访问之外）
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/draft$`), handleSiteDraft],
  // 同一个 /publish 承担两件事，靠 Content-Type 分流：
  //  - 无 body（投稿页把上传草稿切成上线）：handleSitePublish
  //  - JSON body（工作区把草稿发布成一张新的正式站，草稿保留）：handleSitePublishDraft
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/publish$`), handleSitePublishDispatch],
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/files\\/content$`), handleSiteFileContent],
  ['DELETE', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/files$`), handleSiteFileDelete],
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/messages$`), handleSiteMessagesList],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/messages$`), handleSiteMessageAdd],
  // 工作区会话：一个草稿下可以有多条对话
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/threads$`), handleThreadsList],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/threads$`), handleThreadCreate],
  ['PUT', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/threads\\/(\\d+)$`), handleThreadUpdate],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/threads\\/(\\d+)\\/compact$`), handleThreadCompact],
  ['DELETE', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/threads\\/(\\d+)$`), handleThreadDelete],
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/threads\\/(\\d+)\\/messages$`), handleThreadMessages],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/attachments$`), handleAttachmentUpload],
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/attachments\\/(\\d+)$`), handleAttachmentGet],
  // 改动快照与回滚
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/versions$`), handleVersionsList],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/versions\\/(\\d+)\\/restore$`), handleVersionRestore],
  // 整站导出
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/export$`), handleSiteExport],
  // agent 工具集：接模型之前也能手动验证工具是否好用
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/agent\\/tool$`), handleAgentToolRun],
  ['GET', /^\/api\/agent\/tools$/, handleAgentTools],
  ['GET', /^\/api\/agent\/tasks\/([A-Za-z0-9]+)$/, handleAgentTask],
  ['POST', /^\/api\/agent\/tasks\/([A-Za-z0-9]+)\/cancel$/, handleAgentTaskCancel],
  // 卡片自定义封面：GET 公开（卡片匿名可见），PUT/DELETE 走「作者或管理员」
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/cover$`), handleSiteCoverImage],
  ['PUT', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/cover$`), handleSiteCoverUpload],
  ['DELETE', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/cover$`), handleSiteCoverDelete],

  // 社区互动：站名只在作者名下唯一，所以公开接口一律带用户名
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/stats$`), handleSiteStats],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/like$`), handleSiteLike],
  ['DELETE', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/like$`), handleSiteUnlike],
  ['GET', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/comments$`), handleSiteCommentsList],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/comments$`), handleSiteCommentAdd],
  ['DELETE', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/comments\\/(\\d+)$`), handleSiteCommentDelete],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/favorite$`), handleSiteFavorite],
  ['DELETE', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/favorite$`), handleSiteUnfavorite],
  ['POST', new RegExp(`^\\/api\\/sites\\/([a-z0-9-]+)\\/([a-z0-9-]+)\\/coin$`), handleSiteCoin],
  ['GET', /^\/api\/coins$/, handleCoinsSummary],
  ['POST', /^\/api\/coins\/quota$/, handleCoinQuotaRedeem],
  ['POST', /^\/api\/users\/(\d+)\/follow$/, handleUserFollow],
  ['DELETE', /^\/api\/users\/(\d+)\/follow$/, handleUserUnfollow],
  ['GET', /^\/api\/users\/(\d+)\/social$/, handleUserSocial],
  ['GET', /^\/api\/users\/(\d+)\/follow-list$/, handleFollowList],
  ['GET', /^\/api\/users\/search$/, handleUserSearch],

  // 浏览历史 / 收藏夹 / 私信
  ['GET', /^\/api\/history$/, handleHistoryList],
  ['POST', /^\/api\/history$/, handleHistoryRecord],
  ['DELETE', /^\/api\/history$/, handleHistoryClear],
  ['DELETE', /^\/api\/history\/([a-z0-9-]+)\/([a-z0-9-]+)$/, handleHistoryDelete],
  ['GET', /^\/api\/favorites$/, handleFavoritesList],
  ['POST', /^\/api\/favorites\/batch$/, handleFavoritesBatch],
  ['GET', /^\/api\/favorite-folders$/, handleFavoriteFolders],
  ['POST', /^\/api\/favorite-folders$/, handleFavoriteFolderCreate],
  ['POST', /^\/api\/favorite-folders\/rename$/, handleFavoriteFolderRename],
  ['DELETE', /^\/api\/favorite-folders$/, handleFavoriteFolderDelete],
  ['GET', /^\/api\/messages$/, handleConversations],
  ['GET', /^\/api\/messages\/(\d+)$/, handleMessagesWith],
  ['POST', /^\/api\/messages\/(\d+)$/, handleMessageSend],

  ['GET', /^\/api\/admin\/users$/, handleAdminUsers],
  ['POST', /^\/api\/admin\/users\/(\d+)\/status$/, handleAdminUserStatus],
  ['GET', /^\/api\/admin\/sites$/, handleAdminSites],
  ['POST', /^\/api\/admin\/sites\/(\d+)\/status$/, handleAdminSiteStatus],
  ['DELETE', /^\/api\/admin\/sites\/(\d+)$/, handleAdminDeleteSite],
  ['GET', /^\/api\/admin\/banners$/, handleAdminBanners],
  ['POST', /^\/api\/admin\/banners$/, handleAdminBannerCreate],
  ['PUT', /^\/api\/admin\/banners\/(\d+)$/, handleAdminBannerUpdate],
  ['DELETE', /^\/api\/admin\/banners\/(\d+)$/, handleAdminBannerDelete],

  // 后台：模型配置。id 里有 . 和 -，所以路径段用 [a-z0-9._-]+
  ['GET', /^\/api\/admin\/models$/, handleAdminModels],
  ['POST', /^\/api\/admin\/models$/, handleAdminModelSave],
  ['PUT', /^\/api\/admin\/models\/([a-z0-9._-]+)\/enabled$/, handleAdminModelToggle],
  ['PUT', /^\/api\/admin\/models\/([a-z0-9._-]+)\/default$/, handleAdminModelSetDefault],
  ['PUT', /^\/api\/admin\/models\/([a-z0-9._-]+)\/compact$/, handleAdminModelSetCompact],
  ['DELETE', /^\/api\/admin\/models\/([a-z0-9._-]+)$/, handleAdminModelDelete],

  // MCP：运行时用密钥，管理用登录态，两条路互不相交
  ['POST', /^\/mcp$/, handleMcpPost],
  ['POST', /^\/mcp\/([A-Za-z0-9_-]+)$/, handleMcpPostWithKey],
  ['GET', /^\/api\/mcp\/tokens$/, handleMcpTokenList],
  ['POST', /^\/api\/mcp\/tokens$/, handleMcpTokenCreate],
  ['POST', /^\/api\/mcp\/tokens\/(\d+)\/revoke$/, handleMcpTokenRevoke],
];

async function handleRequest(req, res) {
  const { pathname } = new URL(req.url, 'http://internal');

  if (req.method === 'GET' && pathname === '/favicon.ico') {
    res.writeHead(204);
    res.end();
    return;
  }

  for (const [method, pattern, handler] of ROUTES) {
    if (req.method !== method) continue;

    const match = pathname.match(pattern);
    if (match) {
      await handler(req, res, match.slice(1));
      return;
    }
  }

  // MCP 只收 POST：其余方法明确回 405，免得掉进「用户站点」那条路变成误导性的 404
  if (pathname === '/mcp' || pathname.startsWith('/mcp/')) {
    res.writeHead(405, {
      Allow: 'POST',
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return;
  }

  // 平台自己的路由都没命中，最后才考虑用户空间
  if (req.method === 'GET') {
    // /<前缀>/<用户名> → 创作者主页（两段即主页，三段起是站点）
    const userSpace = pathname.match(new RegExp(`^\\/${P}\\/([a-z0-9-]+)\\/?$`));
    if (userSpace) {
      await handleUserPage(req, res);
      return;
    }

    // /<前缀>/<用户名>/<站名> 或 …/站内/相对/路径.css
    const m = pathname.match(new RegExp(`^\\/${P}\\/([a-z0-9-]+)\\/([a-z0-9-]+)(\\/.*)?$`));
    if (m) {
      await handleSite(req, res, [m[1], m[2], m[3] ?? '']);
      return;
    }
  }

  sendHtml(res, 404, messagePage('404', '这里什么都没有。'));
}

// ---------------------------------------------------------------- 通用页面

function escapeHtml(text) {
  return String(text).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

function messagePage(title, message) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · MinePage</title>
<link rel="stylesheet" href="/_assets/style.css">
</head>
<body>
  <main class="narrow center">
    <h1>${escapeHtml(title)}</h1>
    <p class="muted">${escapeHtml(message)}</p>
    <p><a href="/">回到首页</a></p>
  </main>
</body>
</html>`;
}

// ---------------------------------------------------------------- 启动

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    console.error('[error]', err);
    if (!res.headersSent) {
      sendJson(res, 500, { ok: false, message: '服务器出错了' });
    } else {
      res.end();
    }
  });
});

function shutdown(signal) {
  console.log(`\n收到 ${signal}，正在关闭…`);
  server.close(() => {
    closeDb();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

/**
 * 兜底：别让一个漏网的异步异常把整个服务杀掉。
 *
 * 为什么必须有这道网：Node 15+ 的默认行为是 unhandledRejection **直接终止进程**。
 * 而这个进程同时承载着所有用户、所有正在跑的 agent 任务，一次「某个 SDK 内部
 * 把 promise 丢了」就足以让所有人的任务一起中断（真实发生过：agent 思考中
 * 点「停止」，reasoning-fetch 的流里漏出一个 AbortError，服务端整个退出，
 * 用户看到的就是「Server stopped」）。
 *
 * 策略：
 *   - 只记录，不退出。漏掉的 rejection 绝大多数是「已经没人关心的收尾动作」，
 *     让它自生自灭对在线服务更安全。
 *   - 保留完整堆栈，方便定位到底是谁漏的（上面这条就是靠它找到的）。
 */
process.on('unhandledRejection', (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  console.error('[unhandledRejection] 已忽略，服务继续运行:', err.name, '-', err.message);
  console.error(String(err.stack ?? '').split('\n').slice(1, 6).join('\n'));
});

/**
 * uncaughtException 的处理要更保守：同步抛出的异常可能已经把状态搞坏，
 * 继续跑有写坏数据的风险。这里**不直接退出**，但也只记录 ——
 * 因为这些几乎都来自第三方库的回调，不是我们的主流程。
 */
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException] 已忽略，服务继续运行:', err?.name, '-', err?.message);
  console.error(String(err?.stack ?? '').split('\n').slice(1, 6).join('\n'));
});

server.listen(PORT, HOST, async () => {
  try {
    const removed = await deleteExpiredSessions();
    if (removed > 0) console.log(`清理了 ${removed} 条过期会话`);

    // 【2026-11 移除】这里原来有个 pruneDraftSites(24h)：按 updated_at 把
    // status='draft' 的站点整行 DELETE，一天一次。
    //
    // 为什么删掉：它删的**不是**它以为的东西。
    //   注释说「清理没传完就放弃的上传草稿」，但上传建站走 createSite() 不传 status，
    //   默认是 'active'；唯一会建 'draft' 的是工作台的 POST /api/studio/drafts，
    //   也就是用户在「新建对话」里真正在做的项目。
    //   于是这条清理的实际效果是：**用户 24 小时没碰的草稿项目，连同它的
    //   全部对话、agent_tasks、思维链记录一起被静默删除**。用户没设置过这个行为，
    //   也找不到任何开关 —— 表现就是「之前聊过的思维链凭空消失」。
    //
    // 为什么不改成「只删空站点」：仍然会误删「建了但还没写内容」的真实草稿，
    // 而且引入「什么算空」的判断本身就是新的误删风险。宁可让用户手动删。
    //
    // 配额这边是安全的：MAX_DRAFTS_PER_USER（默认 20，见 config.js）在
    // createSite() 里卡着，草稿建到上限会明确报错让人先删，不会无限堆积。

    // agent 任务：上次进程被杀时残留的「跑着」任务要标成失败，
    // 否则前端轮询会一直转圈等一个永远不会结束的任务
    const reaped = await reapStaleTasks();
    if (reaped > 0) console.log(`回收了 ${reaped} 个中断的 agent 任务`);
    // 任务记录不再按时间清理：它存着「执行过程」面板的数据（思考/工具/耗时），
    // 要让过程随对话一起长期可见。这里只兜底清「会话已经不存在」的孤儿行。
    const prunedTasks = await pruneTasks();
    if (prunedTasks > 0) console.log(`清理了 ${prunedTasks} 条找不到会话的孤儿任务`);
    setInterval(() => {
      pruneTasks().catch((err) => console.error('[agent] 清理孤儿任务失败：', err?.message ?? err));
    }, 6 * 3600_000).unref();

    // 模型配置在数据库里：先灌种子（只在空表时），再把注册表载进内存。
    // 必须在这里、处理第一个请求之前完成，否则 resolveModel 会拿到空表。
    const seeded = await seedModelsIfEmpty();
    if (seeded > 0) console.log(`已写入 ${seeded} 个内置模型配置（后台可管理）`);
    const modelCount = await loadModels();

    // 启动时把模型情况打出来，部署后一眼就能看出配没配 key
    const defaultModel = defaultModelId();
    const defCfg = defaultModel ? resolveModel(defaultModel) : null;
    if (defCfg) {
      const keyNote = modelApiKey(defCfg) ? '' : ' ⚠ 没有 key，用之前要先在后台填';
      console.log(`agent 默认模型：${defCfg.label}（${defCfg.model}）${keyNote}`);
      console.log(`agent 模型库：共 ${modelCount} 个，其中 ${allModels().filter((m) => m.enabled).length} 个已启用`);
    } else {
      console.log(`agent 模型库：共 ${modelCount} 个，但没有设置默认模型`);
    }
    if (modelCount > 0 && !canEncrypt()) {
      console.log('提示：没有配置 MODEL_SECRET，后台无法保存 API Key（只能读环境变量 LLM_API_KEY）');
    }

    const created = await ensureAdminAccount();

    console.log(`\nMinePage 跑起来了 → http://${HOST}:${PORT}`);

    if (created) {
      console.log(`
┌──────────────────────────────────────────────┐
   已创建默认管理员账号（只在数据库为空时创建一次）

   用户名   ${created.username}
   密码     ${created.password}
   邮箱     ${created.email}

   ${created.generated ? '! 密码是随机生成的，只在这里显示一次，请立刻保存并改掉。' : '! 密码来自 ADMIN_PASSWORD 环境变量。'}
   登录地址 http://${HOST}:${PORT}/login
└──────────────────────────────────────────────┘`);
    }
  } catch (err) {
    console.error(`\n启动失败：数据库连不上或初始化出错（${MYSQL_HOST}:${MYSQL_PORT}/${MYSQL_DATABASE}）`);
    console.error(err?.message ?? err);
    process.exit(1);
  }
});
