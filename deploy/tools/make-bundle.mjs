// 生成「可直接发出去」的部署包目录：dist/minepage-<版本>/
//
// 做的事：
//   1. 拷源码 + 容器文件 + deploy 脚本 + 演示数据到 dist 目录
//   2. 用 deploy/env.example 生成一份**已填好**的 .env（随机数据库口令，
//      MODEL_SECRET 与演示数据里那份 key 密文配对）
//   3. 写一个「开始这里.md」给收包的人看
//
// 镜像 tar 不在这里做（要 docker save，见 docs/DEPLOY.md 第 6 节），
// 但脚本会检查 dist 目录里有没有 minepage-image*.tar.gz。
//
// 用法（在 MinePage 目录下）：
//   node deploy/tools/make-bundle.mjs
//   ADMIN_PASSWORD=MinePage2026 node deploy/tools/make-bundle.mjs

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const DIST_ROOT = path.join(ROOT, '..', 'dist');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version || '0.0.0';
const outDir = path.join(DIST_ROOT, `minepage-${version}`);

/** 极简 .env 解析（值可带引号）。 */
function parseEnv(text) {
  const out = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const packaging = parseEnv(fs.readFileSync(path.join(ROOT, 'deploy', 'packaging.env'), 'utf8'));
if (!packaging.MODEL_SECRET) {
  console.error('deploy/packaging.env 缺少 MODEL_SECRET：先跑 node deploy/tools/make-packaging-env.mjs');
  process.exit(1);
}

const rand = (n = 16) => crypto.randomBytes(n).toString('hex');
const values = {
  APP_PORT: process.env.APP_PORT || '3000',
  IMAGE_TAG: process.env.IMAGE_TAG || version,
  MYSQL_DATABASE: 'minepage',
  MYSQL_USER: 'minepage',
  MYSQL_PASSWORD: rand(),
  MYSQL_ROOT_PASSWORD: rand(),
  DB_BUFFER_POOL: process.env.DB_BUFFER_POOL || '128M',
  ADMIN_USERNAME: 'admin',
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'MinePage2026',
  MODEL_SECRET: packaging.MODEL_SECRET,
  LLM_BASE_URL: process.env.LLM_BASE_URL || 'https://amr-link.open-design.ai/v1',
  LLM_API_KEY: '',
  AGENT_DEFAULT_MODEL: 'deepseek-v4.1-flash',
  SMTP_HOST: '', SMTP_PORT: '465', SMTP_SECURE: '', SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: '',
};

// ---------------------------------------------------------------- 1. 拷文件
// 不用 fs.cpSync：Windows 上它遇到中文路径会在 unlink 阶段偶发报错。
// 手写递归拷贝（copyFileSync 没这个问题），行为也更可预测。
function copyTree(src, dst) {
  if (fs.statSync(src).isDirectory()) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      copyTree(path.join(src, entry.name), path.join(dst, entry.name));
    }
  } else {
    fs.copyFileSync(src, dst);
  }
}

function copy(rel) {
  const from = path.join(ROOT, rel);
  const to = path.join(outDir, rel);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  copyTree(from, to);
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
// Windows 上 rmSync 偶尔留下降级残留（文件被占用 / 中文路径），这里再清一遍旧说明文件
for (const legacy of ['开始这里.md', '使用说明.md']) {
  const p = path.join(outDir, legacy);
  if (fs.existsSync(p)) fs.rmSync(p, { force: true });
}

for (const file of ['server.js', 'package.json', 'package-lock.json', 'Dockerfile', '.dockerignore', 'docker-compose.yml']) {
  copy(file);
}
for (const dir of ['lib', 'public']) copy(dir);
for (const file of ['deploy/deploy.sh', 'deploy/deploy.ps1', 'deploy/一键启动.cmd', 'deploy/entrypoint.sh',
  'deploy/wait-db.mjs', 'deploy/healthcheck.mjs', 'deploy/env.example',
  'deploy/backup.sh', 'deploy/restore.sh', 'deploy/initdb/README.md', 'docs/DEPLOY.md']) {
  copy(file);
}

// 演示数据（可能不存在：那就是空库启动）
const dump = path.join(ROOT, 'deploy', 'initdb', '01-demo.sql.gz');
if (fs.existsSync(dump)) {
  fs.mkdirSync(path.join(outDir, 'deploy', 'initdb'), { recursive: true });
  fs.copyFileSync(dump, path.join(outDir, 'deploy', 'initdb', '01-demo.sql.gz'));
}

// 离线镜像包（如果在仓库根或 deploy/ 下找到了，就一起带进包里）
const imageCandidates = [ROOT, path.join(ROOT, 'deploy')].flatMap((dir) => {
  try {
    return fs.readdirSync(dir)
      .filter((f) => /^minepage-image.*\.tar(\.gz)?$/.test(f))
      .map((f) => path.join(dir, f));
  } catch {
    return [];
  }
});
if (imageCandidates.length > 0) {
  const src = imageCandidates[0];
  fs.copyFileSync(src, path.join(outDir, path.basename(src)));
  console.log(`已带上镜像包 ${path.basename(src)}（${(fs.statSync(src).size / 1048576).toFixed(1)} MB）`);
}

// ---------------------------------------------------------------- 2. 生成 .env
const template = fs.readFileSync(path.join(ROOT, 'deploy', 'env.example'), 'utf8');
let envText = template;
for (const [key, value] of Object.entries(values)) {
  const re = new RegExp(`^${key}=.*$`, 'm');
  if (re.test(envText)) {
    envText = envText.replace(re, `${key}=${value}`);
  } else {
    envText += `\n${key}=${value}`;
  }
}
fs.writeFileSync(path.join(outDir, '.env'), envText, { mode: 0o600 });

// ---------------------------------------------------------------- 3. 说明文档
// 包根目录放一份 README.md（收包的人第一眼看到的就是它），
// 详细部署手册仍旧在 docs/DEPLOY.md —— README 只做入口和快速开始，不堆细节。
const hasImage = fs.readdirSync(outDir).some((f) => /^minepage-image.*\.tar/.test(f));
const readme = `# MinePage ${version}

极简个人 page 托管 + 社区平台：注册后上传一个 HTML，就能通过
\`/qwq/<用户名>/<站名>\` 访问；首页是社区发现流，管理员在 \`/admin\` 管用户和页面。
智能体可以在站点工作台里直接改页面（多轮对话 + 工具调用）。

**这是一个可以直接运行的部署包**：自带数据库、演示数据和智能体模型配置，
装好 Docker Desktop 后双击一个脚本就能打开完整站点。

## 快速开始

前置条件只有一个：**能跑起来的 Docker Desktop**（Windows 安装时勾选 WSL2 后端），
装完启动它，等托盘图标变绿。

### Windows

1. 双击 \`deploy\\一键启动.cmd\`；
2. 等 1–2 分钟（首次要初始化数据库并导入演示数据）；
3. 浏览器打开 <http://localhost:${values.APP_PORT}>。

### Linux / macOS

\`\`\`bash
./deploy/deploy.sh
\`\`\`

脚本会依次：准备配置 → 载入镜像 → 起容器 → 轮询 \`/healthz\` 确认真的能访问 →
打印网址和账号。

## 账号

| 账号 | 口令 | 用途 |
|---|---|---|
| \`${values.ADMIN_USERNAME}\` | \`${values.ADMIN_PASSWORD}\` | 管理员，进 \`/admin\` |
| \`demo\` | \`demo1234\` | 普通用户，看「新用户」视角 |

数据库里已经预置了 29 个用户和 36 个公开站点（登录会话、聊天记录、收藏历史都是空的），
所以首页一打开就有内容，像是"平台上已经有别人在用"。

## 包内文件

| 路径 | 说明 |
|---|---|
| \`.env\` | 已填好的部署配置（数据库口令、管理员口令、模型主密钥）**别对外公开** |
| \`minepage-image.tar.gz\` | ${hasImage ? '两个镜像（应用 + MySQL 8），已含在包内，不需联网拉镜像' : '未包含：构建时需要联网拉 node / mysql 镜像'} |
| \`deploy/initdb/01-demo.sql.gz\` | 演示数据，只在数据卷为空（第一次启动）时导入 |
| \`deploy/deploy.ps1\` / \`deploy.sh\` / \`一键启动.cmd\` | 一键启动、停止、看日志 |
| \`deploy/backup.sh\` / \`restore.sh\` | 备份 / 恢复数据库 |
| \`Dockerfile\` / \`docker-compose.yml\` / \`lib\` / \`public\` / \`server.js\` | 完整源码，需要重建镜像时用 |
| \`docs/DEPLOY.md\` | 详细部署手册：命令、常见问题、离线出包 |

## 常用命令

\`\`\`bash
docker compose ps            # 看容器状态
docker compose logs -f app   # 应用日志（没配 SMTP 时，注册验证码打印在这里）
docker compose down          # 停止，数据保留
docker compose down -v       # 停止并清空数据（慎用）
\`\`\`

## 常见问题

- **端口 3000 被占用**：\`$env:APP_PORT=13000; .\\deploy\\deploy.ps1\`（Linux：\`APP_PORT=13000 ./deploy/deploy.sh\`）
- **想恢复成初始演示数据**：\`deploy\\deploy.ps1 -Reset\`（会删掉数据卷）
- **agent 提示"没有配置 API Key"**：\`.env\` 里的 \`MODEL_SECRET\` 被换过了。
  它和演示数据里加密的模型 key 是一对，换掉就解不开；改回去或登录后台重填 key。
- **路径别太深或有中文**：Docker Desktop 对中文深层路径偶发不友好，放到 \`D:\\minepage\` 这种短路径最稳。

更多内容见 [docs/DEPLOY.md](docs/DEPLOY.md)。
`;
fs.writeFileSync(path.join(outDir, 'README.md'), readme);

// ---------------------------------------------------------------- 4. 汇报
function dirSize(dir) {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    total += entry.isDirectory() ? dirSize(p) : fs.statSync(p).size;
  }
  return total;
}

const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
console.log(`已生成 ${path.relative(process.cwd(), outDir)}`);
console.log(`  源码 + 脚本 + 演示数据：${mb(dirSize(outDir))}`);
if (hasImage) console.log('  已含镜像 tar');
else console.log('  未含镜像 tar（对方构建时要联网拉 node:22-alpine / mysql:8.4）');
console.log(`  管理员：${values.ADMIN_USERNAME} / ${values.ADMIN_PASSWORD}`);
