// 从 server.js 拆分出来的 StaticAssetServer。
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';

export class StaticAssetServer {
static MIME_TYPES = {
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

// 迷你封面滚动代理：注入到带 ?mpcover=1 的入口页。
// 封面 iframe 是沙箱（opaque origin），父页面摸不到它的内部滚动，
// 只能 postMessage 让页面自己滚 —— 等价于真实浏览器窗口往下翻，
// 「100vh 全屏首屏」这类内容高度跟着视口走的站点也能正常预览下翻。
// mpPeekSpeed：匀速下翻（px/s，到底循环）；mpPeekStop：停下回顶；mpPeekTo：滚到指定位置。
// 一律 behavior:'instant'：模板常设 scroll-behavior:smooth，平滑滚动既拖慢步进又会卡在半路。
static MPEEK_PROXY =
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

static ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

static PUBLIC_DIR = path.join(StaticAssetServer.ROOT, 'public');

constructor({ response }) {
  this.response = response;
}

// 把代理脚本插到最后一个 </body> 前，找不到就追加到末尾；Buffer 进 Buffer 出，string 进 string 出
injectPeekProxy(html) {
  const s = html.toString('utf8');
  const i = s.toLowerCase().lastIndexOf('</body');
  const out = i === -1 ? s + StaticAssetServer.MPEEK_PROXY : s.slice(0, i) + StaticAssetServer.MPEEK_PROXY + s.slice(i);
  return Buffer.isBuffer(html) ? Buffer.from(out, 'utf8') : out;
}

async sendPage(res, filename, status = 200) {
  try {
    const html = await fs.readFile(path.join(StaticAssetServer.PUBLIC_DIR, filename), 'utf8');
    this.response.sendHtml(res, status, html, { 'Cache-Control': 'no-store' });
  } catch {
    this.response.sendHtml(res, 500, this.messagePage('页面文件缺失', '服务器上找不到这个页面。'));
  }
}

async handleAsset(req, res, [file]) {
  // 只放行单层文件名，杜绝 ../ 之类的穿越
  if (!/^[a-zA-Z0-9._-]+$/.test(file) || file.includes('..')) {
    this.response.sendHtml(res, 404, this.messagePage('404', '找不到这个文件。'));
    return;
  }

  try {
    const data = await fs.readFile(path.join(StaticAssetServer.PUBLIC_DIR, file));
    res.writeHead(200, {
      'Content-Type': StaticAssetServer.MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  } catch {
    this.response.sendHtml(res, 404, this.messagePage('404', '找不到这个文件。'));
  }
}

// ---------------------------------------------------------------- 通用页面
escapeHtml(text) {
  return String(text).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

messagePage(title, message) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${this.escapeHtml(title)} · MinePage</title>
<link rel="stylesheet" href="/_assets/style.css">
</head>
<body>
  <main class="narrow center">
    <h1>${this.escapeHtml(title)}</h1>
    <p class="muted">${this.escapeHtml(message)}</p>
    <p><a href="/">回到首页</a></p>
  </main>
</body>
</html>`;
}

contentTypeFor(ext) {
  return StaticAssetServer.MIME_TYPES[ext] ?? 'application/octet-stream';
}
}
