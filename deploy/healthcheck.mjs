// 容器健康检查：GET /healthz，库通了才算健康。
//
// Docker 只用退出码判断：0 = healthy，1 = unhealthy。
// 用 127.0.0.1 而不是 0.0.0.0，避免走对外网卡。
const port = process.env.PORT || '3000';
const url = `http://127.0.0.1:${port}/healthz`;

try {
  const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
  if (!res.ok) {
    console.error(`[healthcheck] ${url} -> HTTP ${res.status}`);
    process.exit(1);
  }
  const body = await res.json().catch(() => ({}));
  if (!body.ok) {
    console.error(`[healthcheck] 不健康：${JSON.stringify(body)}`);
    process.exit(1);
  }
  process.exit(0);
} catch (err) {
  console.error(`[healthcheck] ${url} 不可达：${err?.message ?? err}`);
  process.exit(1);
}
