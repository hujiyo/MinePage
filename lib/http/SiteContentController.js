// 从 server.js 拆分出来的 SiteContentController。
import path from 'node:path';
import { USER_SPACE_PREFIX } from '../config.js';
import { siteService } from '../sites.js';
import { snapshotService } from '../agent/snapshot.js';
import { socialService } from '../social.js';

export class SiteContentController {
// 用户页面一律关进沙箱。
// 关键：绝不能带 allow-same-origin —— 带上之后页面里的脚本能自己解除沙箱，等于没做。
// 现在平台上有了登录 Cookie，这道墙不再是「保险」而是「必需品」。
static SANDBOX_CSP =
  'sandbox allow-scripts allow-forms allow-popups allow-downloads allow-top-navigation-by-user-activation';

constructor({ response, auth, assets }) {
  this.response = response;
  this.auth = auth;
  this.assets = assets;
}

// ---------------------------------------------------------------- 后台：用户 / 站点
serveSiteFile(req, res, filePath, content) {
  const ext = path.extname(filePath).toLowerCase();
  // html / svg / xml 都是可以带脚本的文档类型，必须一起关进沙箱
  const isDoc = ext === '.html' || ext === '.htm' || ext === '.svg' || ext === '.xml';

  const headers = {
    'Content-Type': this.assets.contentTypeFor(ext),
    'X-Content-Type-Options': 'nosniff',
    // HTML 入口保持 no-cache（随时能拿到最新版本，且体积小）；
    // 其余静态资源（css/js/图片/字体/svg/json）给 1 小时浏览器缓存：
    // 翻页、回访、多看几个封面时不再重复下载，是"封面慢"的主要缓解手段。
    'Cache-Control': (ext === '.html' || ext === '.htm') ? 'no-cache' : 'public, max-age=3600',
    // 宣告支持 Range：视频/音频拖进度条走 206，不会每次整包重下
    'Accept-Ranges': 'bytes',
    // 沙箱 CSP 下页面是 opaque origin，字体等子资源请求属跨域，必须带 CORS 头才不报 ERR_FAILED
    'Access-Control-Allow-Origin': '*',
    ...(isDoc ? { 'Content-Security-Policy': SiteContentController.SANDBOX_CSP } : {}),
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

  this.response.sendWithGzip(req, res, 200, headers, content, ext);
}

/**
 * 入口页识别：index.html → index.htm → default.html → 路径最浅的 html → 兜底 index.html。
 * 没带根 index.html 的模板包（如整包源码，首页散在子目录里）靠它落位；
 * 一次 listSiteFiles 把整站路径拉出来挑，不逐个试读 BLOB。
 */
async pickEntryPath(siteId) {
  const files = await siteService.listSiteFiles(siteId);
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
async serveVersionFile(req, res, site, seq, rest, isDraft) {
  if ((await this.auth.isSiteOwner(req, site)) === false) {
    this.response.sendHtml(res, 404, this.assets.messagePage('404', '没有找到这个页面。'));
    return;
  }
  // 已下线的站连作者也不给看版本预览
  if (site.status !== 'active' && !isDraft) {
    this.response.sendHtml(res, 451, this.assets.messagePage('已下线', '这个页面已被管理员下线。'));
    return;
  }

  const isRoot = !rest || rest === '/';
  const rel = isRoot ? '' : rest.slice(1).replace(/^\/+/, '');

  let files;
  try {
    files = await snapshotService.resolveVersion(site.id, seq);
  } catch {
    this.response.sendHtml(res, 404, this.assets.messagePage('404', `没有第 ${seq} 版这个版本。`));
    return;
  }

  // 根路径要落位到那一版的入口页（和实时预览同一套规则）
  if (isRoot) {
    const entry = this.pickEntryFromList([...files.keys()]);
    if (entry !== 'index.html' || !files.has(entry)) {
      // 入口在子目录时跳过去，保持相对路径正确
      this.response.sendRedirect(res, `/@${seq}/${entry}`);
      return;
    }
    const body = files.get('index.html');
    this.serveSiteFile(req, res, 'index.html', body);
    return;
  }

  const body = files.get(rel);
  if (!body) {
    this.response.sendHtml(res, 404, this.assets.messagePage('404', `第 ${seq} 版里没有这个文件：${rel}`));
    return;
  }
  this.serveSiteFile(req, res, rel, body);
}

/**
 * 入口页挑选（只在给定文件列表上算，不查库）。
 * 规则和 pickEntryPath 一致：index.html → index.htm → default.html → 最浅的 html。
 */
pickEntryFromList(paths) {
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

async handleSite(req, res, [username, name, rest = '']) {
  const site = await siteService.findSiteHeaderByUsername(username, name);

  if (!site) {
    this.response.sendHtml(res, 404, this.assets.messagePage('404', `没有找到 /${username}/${name} 这个页面。`));
    return;
  }
  const isDraft = site.status === 'draft';

  // 版本预览：/qwq/<用户名>/<站名>/@<seq>/... 用路径而不是 ?v=N，
  // 这样站内的相对链接（css/style.css、../about.html）会自然带上 @<seq> 前缀，
  // 预览任意一版时它的样式和图片也都能正确取到。
  const versionMatch = /^\/@(\d+)(\/.*)?$/.exec(rest);
  if (versionMatch) {
    await this.serveVersionFile(req, res, site, Number(versionMatch[1]), versionMatch[2] || '/', isDraft);
    return;
  }

  if (site.status !== 'active') {
    // 451 只留给被管理员下线的站；草稿对外「根本不存在」
    if (!isDraft) {
      this.response.sendHtml(res, 451, this.assets.messagePage('已下线', '这个页面已被管理员下线。'));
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
    if (directOpen && (await this.auth.isSiteOwner(req, site)) === false) {
      this.response.sendHtml(res, 404, this.assets.messagePage('404', `没有找到 /${username}/${name} 这个页面。`));
      return;
    }
  }

  // 让浏览器的最终 URL 与入口文件所在目录一致，相对 CSS/JS/图片才能正确解析。
  // 根目录入口需要结尾斜杠；子目录入口直接跳到真实文件路径。
  const url = new URL(req.url, 'http://internal');
  const isRoot = !rest || rest === '/';
  const entryPath = isRoot ? await this.pickEntryPath(site.id) : null;
  const filePath = isRoot ? entryPath : rest.slice(1);
  if (isRoot && (!url.pathname.endsWith('/') || filePath.includes('/'))) {
    // 子目录入口要跳到「/前缀/用户名/站名/实际入口路径」，别把站点那一段弄丢
    const target = filePath.includes('/')
      ? `/${USER_SPACE_PREFIX}/${username}/${name}/${filePath}`
      : `/${USER_SPACE_PREFIX}/${username}/${name}/`;
    this.response.sendRedirect(res, target + url.search);
    return;
  }

  // 子目录入口经过重定向后是文件 URL，直接访问或刷新它仍算一次浏览。
  // 非根请求也要把入口找回来（isRoot 分支里已经算过，不重复查库）。
  const isEntryRequest = isRoot
    || (/\.html?$/i.test(filePath) && filePath === await this.pickEntryPath(site.id));

  // 广场迷你封面专用（?mpcover=1）：给入口 HTML 注入滚动代理脚本，
  // 父页面才能 postMessage 驱动内部下翻；/view/ 等直接访问不带参，不受影响
  const forCover = isEntryRequest && url.searchParams.get('mpcover') === '1';

  const content = await siteService.getSiteFile(site.id, filePath);
  if (content) {
    // 浏览量简单版：只有入口页 +1，站内 css / js 等子资源不算；草稿不算浏览
    if (isEntryRequest && !isDraft) await socialService.incrementViews(site.id);
    this.serveSiteFile(req, res, filePath, forCover && /\.html?$/i.test(filePath) ? this.assets.injectPeekProxy(content) : content);
    return;
  }

  // 老的「单 HTML 文件」站点：内容存在 sites.html 里，只兜入口页
  if (isRoot) {
    const legacy = await siteService.findSiteByUsername(username, name);
    if (legacy && legacy.html && legacy.html.trim() !== '') {
      if (!isDraft) await socialService.incrementViews(site.id);
      this.response.sendHtml(res, 200, forCover ? this.assets.injectPeekProxy(legacy.html) : legacy.html, {
        'Content-Security-Policy': SiteContentController.SANDBOX_CSP,
        'Cache-Control': 'no-cache',
      });
      return;
    }
  }

  this.response.sendHtml(res, 404, this.assets.messagePage('404', `站点里没有这个文件：${filePath}`));
}
}
