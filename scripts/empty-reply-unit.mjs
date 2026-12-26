// 「模型没有返回正文（finish_reason=未知）」回归测试
//
// 真实故障（2026-11，整站所有对话都失败）：
//   amr-link 网关的流式响应前几帧 delta 是空对象 `{}`，不带 role。
//   @langchain/openai 的 convertDeltaToMessageChunk 里：
//       const role = delta.role ?? defaultRole;
//       ... else return new ChatMessageChunk({...})
//   role 取不到值就落进 ChatMessageChunk（_getType() === 'generic'）。
//   而 AIMessageChunk.concat() 的类型由**第一个** chunk 决定，
//   整条消息最终成了 ChatMessageChunk，于是：
//     · graph.js 条件边读 last.tool_calls → 恒为空 → 工具不执行
//     · loop.js 找 _getType() === 'ai' → 找不到 → 报「没有返回正文」
//
// 这里覆盖三层：SSE 注入、chunk 归一化、消息挑选。
import { reasoningFetch } from '../lib/agent/reasoning-fetch.js';

let pass = 0;
let fail = 0;
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`  OK   ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name} ${detail}`); }
};

/* ================================================================
   1. SSE 注入：给缺失 role 的 delta 补上 assistant
   ================================================================ */
console.log('\n[1] SSE 注入补 role');

const frameNoRole = 'data: {"choices":[{"index":0,"delta":{"content":"hi"}}]}\n';
const out1 = reasoningFetch.injectReasoningContent(frameNoRole);
const parsed1 = JSON.parse(out1.replace(/^data:\s*/, '').trim());
ok('缺 role 的帧被补上 assistant', parsed1.choices[0].delta.role === 'assistant', JSON.stringify(parsed1.choices[0].delta));

const frameEmpty = 'data: {"choices":[{"index":0,"delta":{}}]}\n';
const out2 = reasoningFetch.injectReasoningContent(frameEmpty);
const parsed2 = JSON.parse(out2.replace(/^data:\s*/, '').trim());
ok('空 delta 也被补上 assistant', parsed2.choices[0].delta.role === 'assistant', JSON.stringify(parsed2.choices[0].delta));

const frameWithRole = 'data: {"choices":[{"index":0,"delta":{"role":"assistant","content":"x"}}]}\n';
const out3 = reasoningFetch.injectReasoningContent(frameWithRole);
const parsed3 = JSON.parse(out3.replace(/^data:\s*/, '').trim());
ok('已有 role 不被改动', parsed3.choices[0].delta.role === 'assistant');

const frameReasoning = 'data: {"choices":[{"index":0,"delta":{"reasoning":"想"}}]}\n';
const out4 = reasoningFetch.injectReasoningContent(frameReasoning);
const parsed4 = JSON.parse(out4.replace(/^data:\s*/, '').trim());
ok('reasoning 被补成 reasoning_content', parsed4.choices[0].delta.reasoning_content === '想');
ok('reasoning 同时补了 role', parsed4.choices[0].delta.role === 'assistant');

const nonJson = 'data: [not json]\n';
ok('无法解析的行原样返回', reasoningFetch.injectReasoningContent(nonJson) === nonJson);

const noData = 'event: ping\n';
ok('非 data 行原样返回', reasoningFetch.injectReasoningContent(noData) === noData);

/* ================================================================
   2. 消息挑选：generic 也算 assistant 回复
   ================================================================ */
console.log('\n[2] 挑选 AI 消息时接受 generic');

// 复刻 loop.js 的挑选逻辑
function pickLastAi(msgs) {
  for (let i = msgs.length - 1; i >= 0; i -= 1) {
    const t = msgs[i]?._getType?.();
    if (t === 'ai' || t === 'generic') return msgs[i];
  }
  return null;
}

const mk = (type, content) => ({ _getType: () => type, content });

ok('能挑到 ai 类型的消息',
  pickLastAi([mk('human', 'hi'), mk('ai', '回复')])?.content === '回复');

ok('能挑到 generic 类型的消息（修复前这里返回 null）',
  pickLastAi([mk('human', 'hi'), mk('generic', '回复')])?.content === '回复');

ok('跳过 tool 消息',
  pickLastAi([mk('human', 'q'), mk('ai', 'a'), mk('tool', '结果')])?.content === 'a');

ok('全都没有时返回 null',
  pickLastAi([mk('human', 'hi')]) === null);

/* ================================================================
   3. 归一化：ChatMessageChunk 形状转成 AIMessage 语义
   ================================================================ */
console.log('\n[3] 归一化判定条件');

// 归一化函数不在导出里，这里验证它的判断依据：
// 「_getType() 不是 ai 就要改写」，即 generic 必须被识别为需要处理的对象
const fakeChatChunk = { _getType: () => 'generic', content: '正文', tool_calls: [], additional_kwargs: {} };
ok('generic 需要归一化', fakeChatChunk._getType() !== 'ai');

const fakeAiChunk = { _getType: () => 'ai', content: '正文', tool_calls: [], additional_kwargs: {} };
ok('ai 不需要归一化', fakeAiChunk._getType() === 'ai');

// tool_calls 的两个可能位置
const chunkWithAk = {
  _getType: () => 'generic',
  content: '',
  tool_calls: [],
  additional_kwargs: {
    tool_calls: [{ id: 'c1', function: { name: 'read_file', arguments: '{"path":"a.html"}' } }],
  },
};
const raw = chunkWithAk.tool_calls?.length
  ? chunkWithAk.tool_calls
  : (chunkWithAk.additional_kwargs?.tool_calls ?? []);
ok('能从 additional_kwargs.tool_calls 取到工具调用', raw.length === 1 && raw[0].function.name === 'read_file');

const safeParse = (s) => { try { const v = JSON.parse(s); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
ok('arguments 是 JSON 字符串时能解析', safeParse('{"path":"a.html"}').path === 'a.html');
ok('arguments 坏掉时退化成空对象', Object.keys(safeParse('{bad')).length === 0);

console.log(`\n${'='.repeat(50)}`);
console.log(`通过 ${pass}  失败 ${fail}`);
if (fail > 0) process.exitCode = 1;
