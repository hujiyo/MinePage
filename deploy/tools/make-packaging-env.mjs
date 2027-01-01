// 打包用的一次性准备脚本：生成本次演示包专用的密钥材料。
//
// 产出 deploy/packaging.env（已在 .gitignore 里，绝不进仓库），内容：
//   MODEL_SECRET         —— 加密模型 key 用的主密钥（包里要和库里的密文配对）
//   MODEL_KEY_CIPHER     —— 用上面这把 secret 加密后的模型 key（写进演示库）
//   DEMO_LOCKED_HASH     —— 演示用户统一用的「谁都登不上」的口令哈希
//   DEMO_ACCOUNT_HASH    —— demo 账号的口令哈希（明文见 DEMO_ACCOUNT_PASSWORD）
//   DEMO_ACCOUNT_PASSWORD
//
// 用法（在 MinePage 目录下）：
//   node deploy/tools/make-packaging-env.mjs
//
// 重复执行是安全的：已有的 MODEL_SECRET / 密文会沿用，不会把已发的包弄失效。
// 想彻底重来：删掉 deploy/packaging.env 再跑一次（库里旧密文会解不开，要重新出包）。

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const OUT = path.join(ROOT, 'deploy', 'packaging.env');
const DEV_ENV = path.join(ROOT, '.env');

/** 极简 .env 解析（只认 KEY=VALUE，值可带引号）。 */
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

function readIfExists(file) {
  try {
    return parseEnv(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

const existing = readIfExists(OUT);
const devEnv = readIfExists(DEV_ENV);

const modelSecret = existing.MODEL_SECRET || crypto.randomBytes(32).toString('hex');
const llmKey = existing.MODEL_KEY_PLAIN || process.env.LLM_API_KEY || devEnv.LLM_API_KEY || '';

if (!llmKey) {
  console.error('没有拿到 LLM_API_KEY：先在 MinePage/.env 里填好，或用环境变量传进来。');
  process.exit(1);
}

// crypto.js 在调用时才读 MODEL_SECRET，所以这里先塞进环境再 import
process.env.MODEL_SECRET = modelSecret;
const { secretVault } = await import('../../lib/agent/crypto.js');
const { authService } = await import('../../lib/auth.js');

const cipher = existing.MODEL_KEY_CIPHER || secretVault.encryptSecret(llmKey);
if (!cipher) {
  console.error('加密失败：检查 MODEL_SECRET 是否为空。');
  process.exit(1);
}

// 演示用户：口令谁也猜不到（真随机，用完就丢），界面上就是个「别人的账号」
const lockedHash = existing.DEMO_LOCKED_HASH || authService.hashPassword(crypto.randomBytes(24).toString('hex'));
// 给老师留一个能登的普通账号
const demoPassword = existing.DEMO_ACCOUNT_PASSWORD || 'demo1234';
const demoHash = existing.DEMO_ACCOUNT_HASH || authService.hashPassword(demoPassword);

const body = [
  '# 由 deploy/tools/make-packaging-env.mjs 生成，打包专用，不要提交、不要外发。',
  '# 里面的 MODEL_SECRET 与演示库里的 key 密文一一对应，换掉就解不开了。',
  `MODEL_SECRET=${modelSecret}`,
  `MODEL_KEY_CIPHER=${cipher}`,
  `DEMO_LOCKED_HASH=${lockedHash}`,
  `DEMO_ACCOUNT_HASH=${demoHash}`,
  `DEMO_ACCOUNT_PASSWORD=${demoPassword}`,
  `MODEL_KEY_PLAIN=${llmKey}`,
  '',
].join('\n');

fs.writeFileSync(OUT, body, { mode: 0o600 });
console.log(`已写入 ${path.relative(ROOT, OUT)}`);
console.log(`  MODEL_SECRET        长度 ${modelSecret.length}`);
console.log(`  模型 key 密文        长度 ${cipher.length}（明文 ${llmKey.length}，不打印）`);
console.log('  演示账号            demo / demo1234（口令哈希已生成）');
