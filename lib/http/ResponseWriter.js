// 从 server.js 拆分出来的 ResponseWriter。
import zlib from 'node:zlib';
import { HOST, PORT, MAX_HTML_BYTES, SESSION_COOKIE, COOKIE_SECURE } from '../config.js';
import { authService } from '../auth.js';

export class ResponseWriter {
// 可压缩的文本类扩展名；图片/字体/视频已是二进制，压了更慢，不列。
static GZIP_EXTS = new Set([
  '.html', '.htm', '.css', '.js', '.mjs', '.json', '.svg', '.xml', '.txt', '.map', '.webmanifest',
]);

static GZIP_MIN_BYTES = 512;

// ---------------------------------------------------------------- 基础工具
originOf(req) {
  return `http://${req.headers.host ?? `${HOST}:${PORT}`}`;
}

sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/** 单页 HTML 超限的提示：上限从 MAX_HTML_BYTES 现算，不写死数字（曾经两个入口各写一个数）。 */
htmlTooBigMessage() {
  return `文件太大了，单个 HTML 上限 ${Math.round(MAX_HTML_BYTES / 1024 / 1024)} MB`;
}

sendHtml(res, status, html, extraHeaders = {}) {
  const body = Buffer.from(html, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': body.length,
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

sendRedirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

/**
 * 未登录访问需要登录的页面时的统一出口：带上 ?next= 让登录后能回到原处。
 * 只回写 pathname + search（不带 origin），登录页那边也会校验必须是站内相对地址，
 * 所以不存在开放重定向。
 */
sendLoginRedirect(req, res) {
  let target = '/';
  try {
    const u = new URL(req.url, 'http://internal');
    target = u.pathname + u.search;
  } catch { /* URL 解析不了就回首页 */ }
  this.sendRedirect(res, '/login?next=' + encodeURIComponent(target));
}

/** 请求头里是否声明接受 gzip。 */
acceptsGzip(req) {
  return /\bgzip\b/i.test(String(req.headers['accept-encoding'] ?? ''));
}

/**
 * 按需 gzip：客户端不接、非文本类型、体积太小三种情况都原样返回。
 * 返回 { body, gzip }，调用方据此决定要不要写 Content-Encoding 与 Vary。
 * 关键点：压缩做在应用里，本地/生产同一份代码都生效，不再依赖 nginx 的 gzip 配置。
 */
maybeGzip(req, input, ext) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  if (!ResponseWriter.GZIP_EXTS.has(ext) || buf.length < ResponseWriter.GZIP_MIN_BYTES || !this.acceptsGzip(req)) {
    return { body: buf, gzip: false };
  }
  return { body: zlib.gzipSync(buf), gzip: true };
}

/** 按 gzip 结果补头并下发一条响应（Content-Length 用压缩后的真实长度）。 */
sendWithGzip(req, res, status, headers, input, ext) {
  const { body, gzip } = this.maybeGzip(req, input, ext);
  res.writeHead(status, {
    ...headers,
    ...(gzip ? { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } : {}),
    'Content-Length': body.length,
  });
  res.end(body);
}

setSessionCookie(res, token, maxAge) {
  res.setHeader(
    'Set-Cookie',
    authService.buildCookie(SESSION_COOKIE, token, { maxAge, secure: COOKIE_SECURE }),
  );
}

/** 下发一个 zip 响应（附件下载）。 */
sendZip(res, filename, buf) {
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

/** If-None-Match 是否命中（支持逗号分隔的多值与 *）。 */
ifNoneMatchHit(req, etag) {
  const raw = String(req.headers['if-none-match'] ?? '').trim();
  if (!raw) return false;
  return raw.split(',').map((s) => s.trim()).some((s) => s === '*' || s === etag);
}
}
