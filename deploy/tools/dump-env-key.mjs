// 把 packaging.env 里的某个键读出来写到一个纯 ASCII 文件。
// 为什么要这个小工具：PowerShell 5.1 默认按 GBK 读 UTF-8 文件，
// 中文字节会把后面的换行吃掉，导致「行」粘在一起、键看起来不存在。
// 用它抽值最稳。
//
// 用法：node deploy/tools/dump-env-key.mjs MODEL_SECRET out.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PACK = path.join(ROOT, 'deploy', 'packaging.env');

const key = process.argv[2];
const out = process.argv[3] || '-';
if (!key) {
  console.error('用法：node deploy/tools/dump-env-key.mjs <KEY> [输出文件]');
  process.exit(1);
}

const text = fs.readFileSync(PACK, 'utf8');
const re = new RegExp(`^${key}=(.*)$`, 'm');
const m = re.exec(text);
if (!m) {
  console.error(`packaging.env 里没有 ${key}`);
  process.exit(1);
}
const value = m[1].trim();

if (out === '-') {
  console.log(value);
} else {
  fs.writeFileSync(out, value, 'ascii');
  console.log(`已写入 ${out}（${value.length} 字节）`);
}
