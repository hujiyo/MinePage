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

// ---------------------------------------------------------------- 3. 说明
const hasImage = fs.readdirSync(outDir).some((f) => /^minepage-image.*\.tar/.test(f));
const readme = `# MinePage ${version} · 一键部署包

这个文件夹里的东西可以直接发给别人：对方装好 Docker Desktop，双击
\`deploy\\一键启动.cmd\`（Windows）或跑 \`./deploy/deploy.sh\`（Linux/macOS），
等一两分钟就能在浏览器打开 http://localhost:${values.APP_PORT}。

## 里面有什么

| 路径 | 说明 |
|---|---|
| \`.env\` | 已经填好的部署配置（数据库口令、管理员口令、模型主密钥）**别公开外发** |
| \`deploy/initdb/01-demo.sql.gz\` | 演示数据：29 个预置用户 + 36 个站点 + 一条带密文 key 的模型配置 |
| \`deploy/deploy.ps1\` / \`deploy.sh\` | 一键启动脚本（生成配置 → 起容器 → 等健康 → 打印账号） |
| \`deploy/backup.sh\` / \`restore.sh\` | 备份 / 恢复数据库 |
| \`docs/DEPLOY.md\` | 完整部署说明、常见问题、离线出包方法 |
| \`minepage-image.tar.gz\` | ${hasImage ? '**已包含**：两个镜像（应用 + MySQL），对方不需要联网拉镜像' : '**未包含**：构建时需要联网拉 node / mysql 镜像'} |

## 怎么用

1. 装 Docker Desktop（Windows 勾选 WSL2 后端），启动它，等托盘图标变绿；
2. 双击 \`deploy\\一键启动.cmd\`；
3. 脚本跑完会打印：

\`\`\`
网址      http://localhost:${values.APP_PORT}
管理后台  http://localhost:${values.APP_PORT}/admin
管理员    ${values.ADMIN_USERNAME} / ${values.ADMIN_PASSWORD}
\`\`\`

演示时会用到的账号：

| 账号 | 口令 | 说明 |
|---|---|---|
| ${values.ADMIN_USERNAME} | ${values.ADMIN_PASSWORD} | 管理员，进 /admin |
| demo | demo1234 | 普通用户，看「新用户」视角 |

## 注意

- \`.env\` 里的 \`MODEL_SECRET\` 和演示数据里加密的模型 key 是**一对**，
  换了它，agent 会提示「没有配置 API Key」。
- 演示数据只在**数据卷为空**时导入；想重来：\`deploy\\deploy.ps1 -Reset\`。
- 路径尽量放短一点（例如 \`D:\\minepage\`），Docker Desktop 对中文深层路径偶发不友好。
- 端口 3000 被占用时：\`$env:APP_PORT=13000; .\\deploy\\deploy.ps1\`。
`;
fs.writeFileSync(path.join(outDir, '开始这里.md'), readme);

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
