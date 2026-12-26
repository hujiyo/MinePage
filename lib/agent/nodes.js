// 两个图节点的真实实现：agent（调模型）和 tools（执行工具）。
//
// 这里把现有的 prompt.js / tools.js / 模型层接到 LangGraph 上，
// 同时保留原有的对外契约：onEvent / onDelta / 折叠 / 预算。
//
// 关键设计：节点的返回值是「状态增量」，不是完整状态。
// LangGraph 的 reducer 负责把它合并进全局状态 —— 所以这里不需要手写
// messages.push()，也不需要维护 toolMessageIndexes 那种下标数组。

import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from '@langchain/core/messages';
import { AGENT_MAX_STEPS, AGENT_TOOL_BUDGET_CHARS, AGENT_TOOL_TIMEOUT_MS } from '../config.js';
import { agentToolkit } from './tools.js';
import { promptBuilder } from './prompt.js';
import { siteService } from '../sites.js';
import { attachmentStore } from './attachments.js';

/** 折叠后的占位内容。和旧 loop.js 保持一致，便于对比。 */
const FOLDED = '{"note":"（这一步的结果已省略以节省上下文，需要的话请重新调用）"}';

export class AgentNodeFactory {
  /**
   * 把「文字 + 图片」拼成模型能吃的 user content。
   * 逻辑与旧 loop.js 的 buildUserContent 一致，只是返回 LangChain 的消息对象。
   */
  buildUserMessage(userText, attachments, cfg) {
  const imgs = Array.isArray(attachments) ? attachments.filter((a) => a && a.bytes?.length) : [];

  let text = String(userText ?? '').trim();
  if (!text && !imgs.length) text = '（用户没有输入文字）';

  // 没图：纯字符串最简单，老模型也认
  if (!imgs.length) return new HumanMessage(text);

  // 有图但模型看不了：降级成文字说明，不静默丢图
  if (!cfg?.supportsVision) {
    return new HumanMessage(
      `${text}\n\n（这条消息附了 ${imgs.length} 张图片，但当前模型「${cfg?.label ?? ''}」看不了图片。换个能看图的模型再问一次吧。）`,
    );
  }

  // 多模态：LangChain 的 content 数组格式
  const content = [{ type: 'text', text: text || '看看这些图片' }];
  for (const a of imgs) {
    const part = attachmentStore.toImagePart(a.mime, a.bytes);
    // LangChain 用 { type:'image_url', image_url:{ url } }，和 OpenAI 一致
    content.push({ type: 'image_url', image_url: { url: part.image_url.url } });
  }
  return new HumanMessage({ content });
  }

  /**
   * 造 agent 节点。
   *
   * @param {object} opt
   *   model      LangChain 的 BaseChatModel（已 bindTools）
   *   cfg        模型配置（算预算、判断能不能看图）
   *   site       站点行
   *   mode       'code' 带工具 / 'chat' 不带
   *   summary    早期对话摘要
   *   signal     AbortSignal
   *   emit       事件回调（llm_start / retry / step_end）
   *   onDelta    流式回调
   *   onRetry    重试回调
   * @returns {Function} 节点函数
   */
  makeAgentNode({
    model, cfg, site, mode, summary, signal, emit, onDelta, onRetry, bump,
    needsSystemPrompt,
  }) {
    return async (state) => {
    // 消息由调用方用 buildTurnMessages 传进来（只有本轮用户消息），
    // 历史由 checkpoint 自动追加。这里负责：
    //   1. 全新会话时补 system prompt
    //   2. 折叠过长的工具结果
    //   3. 调模型、产出增量
    let messages = state.messages;
    let systemMessage = null;

    // system prompt 的注入规则：
    //   - 会话里还没有 SystemMessage → 插到最前面（作为第一条）
    //   - 已经有 → 不重复加（哪怕它不在第 0 位，也不再追加第二个）
    //
    // 为什么不能只看「本轮是不是首轮」：LangGraph 的 messagesStateReducer
    // 是**追加**语义，节点返回的会被 append 到尾部。所以首轮返回 [sys, reply]
    // 会得到 [human, sys, reply] —— system 跑到 human 后面去了。
    // 因此这里改成：注入一次后，后续轮次通过 state 里已有的 system 判断，不再加。
    const hasSystem = messages.some((m) => m?._getType?.() === 'system');
    if (!hasSystem && messages.length > 0) {
      systemMessage = await this.buildSystemMessage({ site, mode, summary });
      // 只喂给模型时放在最前；写回状态时靠 reducer 追加到尾部，
      // 下一轮就有 system 了，不会重复注入。
      messages = [systemMessage, ...messages];
    }

    // 顺序很重要：先净化非法序列，再折叠。
    // 反过来（先折叠）会重建 ToolMessage 对象，把 tool_call_id 搞丢，
    // 又变成非法结构（这是踩过的坑）。
      messages = this.sanitizeMessages(messages);
      messages = this.foldToolResults(messages);

    const step = (state.steps ?? 0) + 1;
    const at = Date.now();
    emit?.({ type: 'llm_start', step, at });

    let reply;
    try {
      reply = await this.streamModel({ model, messages, signal, onDelta, onRetry, bump });
    } catch (err) {
      // 取消要给出符合直觉的收尾，不当成失败。
      //
      // 判断不能用 `signal?.aborted` 单看：undici 把 abort 传播成
      // `TypeError: terminated` 是**异步**的，抛到我们手里时 signal.aborted
      // 可能还是 false（实测：90 秒空闲超时触发后，错误以 terminated 抛出，
      // 但此时读 signal.aborted 仍为 false）。所以这里同时看错误本身。
      if (signal?.aborted || this.isAbortError(err)) {
        return {
          messages: [],
          finish: 'aborted',
          steps: step - 1,
        };
      }
      throw err;
    }

    emit?.({ type: 'step_end', step, reason: reply.tool_calls?.length ? 'tools' : 'done', ms: Date.now() - at, at: Date.now() });

    // 步数到顶且还有工具要调：不再执行，直接收尾
    const calls = reply.tool_calls ?? [];
    const hitMax = calls.length > 0 && step >= AGENT_MAX_STEPS;

    // 注入过 system prompt 的话，必须把它一起写回状态。
    // 只改局部变量 messages 是不够的 —— reducer 只认返回值，
    // 否则下一轮 getTuple 看到「有消息了」就不再注入，system prompt 永久丢失。
    // 注入过 system prompt 的话，把它一起写回状态（reducer 会追加到尾部）。
    // 只喂给模型不够 —— 不写回的话下一轮 state 里还是没有 system，
    // 就会每轮重新注入一个，历史里堆积多个 SystemMessage。
    const outMessages = systemMessage ? [systemMessage, reply] : [reply];


    return {
      messages: outMessages,
      steps: step,
      usage: {
        inputTokens: Number(reply.usage_metadata?.input_tokens ?? 0),
        outputTokens: Number(reply.usage_metadata?.output_tokens ?? 0),
      },
      // 思考内容汇总。两种字段名都要认：LangChain 转换器认 reasoning_content，
      // 部分网关（原生格式）只给 reasoning。流式那条路径已经通过
      // reasoning-fetch.js 补成了 reasoning_content，这里两边兜一下。
      reasoning: reply.additional_kwargs?.reasoning_content
        ?? reply.additional_kwargs?.reasoning
        ?? '',

      // finish 一旦置上，条件边就结束循环
      finish: hitMax ? 'max-steps' : '',
    };
  };
}

/**
 * 调模型并把流式增量转出去。
 *
 * LangChain 的 .stream() 产出 AIMessageChunk，要手动拼成完整 AIMessage。
 * 拼装必须用 AIMessageChunk.concat()，不能自己拼字符串 ——
 * 否则 tool_calls 会被拆散（OpenAI 的流式里 tool_calls 是按 index 分片的）。
 */
  async streamModel({ model, messages, signal, onDelta, onRetry, bump }) {
  let lastErr = null;
  const maxRetries = 2;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    let started = false;
    try {
      const stream = await model.stream(messages, { signal });
      let acc = null;

      for await (const chunk of stream) {
        // 收到任何 chunk 就续命：空闲看门狗靠这个判断「还活着」。
        // 放在最前面，连只有 usage 的收尾 chunk 也算活动。
        bump?.();

        // **先 reasoning 后 text**，顺序不能反。
        //
        // 上游网关的推送顺序是「整段思考推完，再推正文」（实测 949 字思考
        // 全在 content 之前，T 之后再无 R）。但同一个 chunk 里可能同时带
        // 两个字段的尾巴，之前这里写成「先 text 后 reasoning」，
        // 落库后就变成 T 在 R 前面 —— 这是本地代码引入的错序，不是上游。
        const reasoningDelta = chunk.additional_kwargs?.reasoning_content
          ?? chunk.additional_kwargs?.reasoning
          ?? '';
        if (reasoningDelta) onDelta?.(String(reasoningDelta), 'reasoning');

        // 正文增量：只有非空才对用户可见
        const textDelta = this.extractText(chunk);
        if (textDelta) {
          started = true;
          onDelta?.(textDelta, 'text');
        }

        // 拼装完整消息
        acc = acc === null ? chunk : acc.concat(chunk);
      }

      if (!acc) throw new Error('模型没有返回任何内容');
      return this.normalizeAssistantChunk(acc);
    } catch (err) {
      lastErr = err;
      const retryable = !started && !signal?.aborted && this.isRetryableErr(err) && attempt < maxRetries;
      if (!retryable) throw err;
      const wait = 500 * 2 ** attempt + Math.random() * 200;
      onRetry?.(err, attempt + 1, maxRetries, Math.round(wait));
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  throw lastErr;
}

/**
 * 把流式拼接结果归一化成 **AIMessage**。
 *
 * 为什么需要（2026-11 修，曾导致整站所有对话都报「模型没有返回正文」）：
 *
 * amr-link 网关的流式响应里，**前几帧的 delta 是空对象 `{}`**（不带 role、
 * 不带 content）。@langchain/openai 的 convertDeltaToMessageChunk 在
 * `delta.role ?? defaultRole` 都取不到值时会走进最后一个 else 分支：
 *
 *     else return new ChatMessageChunk({ content: "", role, ... })
 *
 * 于是流里前几个 chunk 是 **ChatMessageChunk**（`_getType() === 'generic'`），
 * 之后的才是 AIMessageChunk。而 `AIMessageChunk.concat()` 的类型由
 * **第一个** chunk 决定 —— 整条消息最终就成了 ChatMessageChunk。后果：
 *
 *   1. `message.tool_calls` 恒为空数组（工具调用被塞进 additional_kwargs）
 *      → graph.js 条件边看不到 tool_calls → 工具一个都不执行
 *   2. `_getType() === 'generic'` → loop.js 挑不到 AI 消息
 *      → 不管模型说了什么都判定成「没有返回正文（finish_reason=未知）」
 *
 * 在 reasoning-fetch.js 里补 role 只能救「有内容的帧」，救不了空 delta
 *（空 delta 补上 role 之后仍然缺 content，LangChain 还是按同一分支建
 * ChatMessageChunk；实测确认）。
 *
 * 所以在这里做最后一道归一化：不管上游怎么折腾，交给 LangGraph 的一定是
 * 标准 AIMessage。工具调用、正文、response_metadata 全部原样搬运。
 *
 * @param {object} chunk 流式拼接后的消息（AIMessageChunk 或 ChatMessageChunk）
 * @returns {AIMessage}
 */
  normalizeAssistantChunk(chunk) {
  const type = chunk?._getType?.();
  // 已经是标准 assistant 消息，原样返回（保留 AIMessageChunk 的语义）
  if (type === 'ai') return chunk;

  // generic（ChatMessageChunk）以及其他非标准类型，统一改写成 AIMessage。
  //
  // tool_calls 可能在两个位置：
  //   - ChatMessageChunk 会把它们放在 additional_kwargs.tool_calls（OpenAI 原始形状）
  //   - 少数情况下直接挂在 chunk.tool_calls 上
  // 两边都兜一下，避免工具调用丢失。
  const rawCalls = chunk?.tool_calls?.length
    ? chunk.tool_calls
    : (chunk?.additional_kwargs?.tool_calls ?? []);

  const toolCalls = rawCalls.map((c) => ({
    id: c.id,
    name: c.function?.name ?? c.name,
    args: c.function?.arguments
      ? this.safeParseJson(c.function.arguments)
      : (c.args ?? {}),
    type: 'tool_call',
  })).filter((c) => c.name);

  return new AIMessage({
    content: chunk?.content ?? '',
    tool_calls: toolCalls,
    additional_kwargs: chunk?.additional_kwargs ?? {},
    response_metadata: chunk?.response_metadata ?? {},
    usage_metadata: chunk?.usage_metadata,
    id: chunk?.id,
  });
}

/** 网关的 arguments 是 JSON 字符串，解析失败就当空对象（别让一次坏参数废掉整轮）。 */
  safeParseJson(s) {
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

/** 从 chunk 里取文本增量。LangChain 的 content 可能是字符串或数组。 */
  extractText(chunk) {
  const c = chunk?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) {
    return c.filter((p) => p?.type === 'text').map((p) => p.text ?? '').join('');
  }
  return '';
}

/** 哪些错误值得重试。和旧 llm.js 的 isRetryable 口径一致。 */
  isRetryableErr(err) {
  // 取消类错误永远不重试（重试只会又跑一次再被掐）
  if (this.isAbortError(err)) return false;
  const status = err?.status ?? err?.response?.status;
  if (status === 429) return true;
  if (status >= 500) return true;
  const name = String(err?.name ?? '');
  if (name.includes('Timeout') || name.includes('Abort')) return false;  // 取消不重试
  const msg = String(err?.message ?? '');
  if (/timeout|ETIMEDOUT|ECONNRESET|socket hang up/i.test(msg)) return true;
  return false;
}

/**
 * 这个错误是不是「被取消」。
 *
 * 为什么要专门判这个：Node 内置 fetch（undici）收到 abort 后抛的是
 *   `TypeError: terminated`（堆栈里是 Fetch.onAborted）
 * 而不是标准的 `AbortError`。如果只认 `err.name === 'AbortError'`，
 * 就会把它当成网络故障，最终把一串英文堆栈甩给用户。
 *
 * 实测：空闲超时触发 controller.abort() 后，90 秒那条路径抛出来的
 * 就是这个 terminated，而且此刻 signal.aborted 读出来仍是 false。
 */
  isAbortError(err) {
  if (!err) return false;
  const name = String(err.name ?? '');
  if (name === 'AbortError') return true;
  const msg = String(err.message ?? '');
  // undici 的 terminated / The operation was aborted
  if (/^(terminated|this operation was aborted)$/i.test(msg.trim())) return true;
  if (err.code === 'ABORT_ERR' || err.code === 'UND_ERR_ABORTED') return true;
  // cause 里可能才是真身
  if (err.cause && err.cause !== err) return this.isAbortError(err.cause);
  return false;
  }

/**
 * 造 tools 节点：把上一条 assistant 消息里的 tool_calls 逐个执行。
 *
 * 注意：这里必须为每个 tool_call 产出对应的 ToolMessage，
 * 且 tool_call_id 要一一对上，否则下一轮模型会报错。
 */
  makeToolsNode({ siteId, userId, signal, emit, onStep, bump }) {
  return async (state) => {
    const last = state.messages[state.messages.length - 1];
    const calls = last?.tool_calls ?? [];
    /** 当前是第几步（agent 节点刚把它写进 state）。工具事件都带上它，方便分轮。 */
    const stepNo = state.steps ?? 0;

    const outMessages = [];
    const summaries = [];
    let chars = 0;

    for (const call of calls) {
      if (signal?.aborted) break;

      const name = call.name ?? '';
      const args = call.args ?? {};
      const callId = call.id ?? `call_${Date.now()}_${summaries.length}`;
      const pathArg = typeof args?.path === 'string' ? args.path : null;

      // 「开始执行」事件必须在 await 之前发。
      //
      // 为什么重要：以前只有 tool_end，所以工具真正在跑的那几十毫秒到几十秒里，
      // 界面上什么都看不到，只能显示千篇一律的「正在思考…」——
      // 用户会以为卡死了，甚至去点「停止」。
      // 有了这条，前端就能显示「正在读取 index.html…」这种具体动作。
      emit?.({
        type: 'tool_start',
        name,
        path: pathArg,
        step: stepNo,
        at: Date.now(),
      });

      let payload;
      let ok = true;
      const start = Date.now();

      try {
        payload = await this.withTimeout(
          agentToolkit.runAgentTool(name, args, { siteId, userId }),
          AGENT_TOOL_TIMEOUT_MS,
          name,
        );
      } catch (err) {
        ok = false;
        // 业务错误原样告诉模型，它才知道怎么改
        payload = { error: err?.message ?? String(err) };
      }
      // 工具跑完也算活动：否则「大文件读完→下一轮模型思考」这段空档会被误判空闲
      bump?.();

      const ms = Date.now() - start;
      const body = JSON.stringify(payload);
      chars += body.length;

      const summary = {
        name,
        ok,
        path: pathArg,
        error: ok ? null : payload.error,
        ms,
      };
      summaries.push(summary);

      onStep?.({ name, args, ok, error: summary.error, path: summary.path });
      emit?.({
        type: 'tool_end',
        name,
        step: stepNo,
        ok,
        path: summary.path,
        error: summary.error,
        bytes: typeof payload?.size === 'number' ? payload.size : null,
        ms,
        at: Date.now(),
      });

      outMessages.push(new ToolMessage({ content: body, tool_call_id: callId }));
    }

    return {
      messages: outMessages,
      toolCalls: summaries,
      toolChars: chars,
    };
  };
}

/**
 * 给一个 Promise 加超时。超时后抛错，让上层把它当成「工具失败」回灌给模型。
 *
 * 为什么工具要单独超时：整轮不再有总时长上限了，如果某个工具（慢查询、
 * 超大文件）卡死，空闲看门狗会以为连接断了。工具级超时能给出更准确的错误。
 */
  withTimeout(promise, ms, toolName) {
  if (!Number.isFinite(ms) || ms <= 0) return promise;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const t = setTimeout(() => {
        reject(new Error(`工具「${toolName}」执行超过 ${Math.round(ms / 1000)} 秒，已中止`));
      }, ms);
      // 别让这个计时器拖住进程退出
      if (typeof t.unref === 'function') t.unref();
    }),
  ]);
}

/**
 * 把历史整理成「网关一定接受」的形状。
 *
 * 为什么需要：用户点停止时，检查点里可能留下**结构非法**的消息序列，例如
 *   ai(tool_calls=[pV2587]) → human("继续") → tool(pV2587)
 * 也就是 tool 响应没有紧跟在声明的 assistant 后面（中间隔了一条 human）。
 * OpenAI 兼容网关对这种结构直接返回 400 upstream_error，
 * 表现就是「中断之后再继续，永远失败」。
 *
 * 为什么不用「补一条占位 ToolMessage」来修：LangGraph 的 messagesStateReducer
 * 是**追加**语义，补出来的消息只会跑到数组末尾，还是排在 human 后面，
 * 结构依然非法（这个坑实测踩过）。
 *
 * 所以这里改成「就地净化」：发请求前把配不上的 tool_calls 从 AI 消息上摘掉，
 * 并把孤立的 tool 消息丢弃。这样无论检查点里积了多少脏数据，请求永远合法。
 *
 * 只影响本次请求，不改状态 —— 状态保持原样，每次发请求前都净化一遍即可。
 */
  sanitizeMessages(messages) {
  const out = [];

  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    const type = msg?._getType?.();

    // 孤立的 tool（前面没有声明它的 assistant）：直接丢弃
    if (type === 'tool') continue;

    const calls = msg?.tool_calls ?? [];
    if (!calls.length) {
      out.push(msg);
      continue;
    }

    // 看紧跟着的连续 tool 消息里，哪些 call id 有响应
    const matched = new Map();
    let j = i + 1;
    for (; j < messages.length; j += 1) {
      const m = messages[j];
      if (m?._getType?.() !== 'tool') break;
      if (m.tool_call_id) matched.set(m.tool_call_id, m);
    }

    const keepCalls = calls.filter((c) => matched.has(c.id));

    if (keepCalls.length === calls.length) {
      // 全部配对成功：原样保留
      out.push(msg);
      for (const c of calls) out.push(matched.get(c.id));
    } else if (keepCalls.length === 0) {
      // 一个都没配上：把 tool_calls 整个摘掉，退化成普通 assistant 文本消息。
      // content 为空时补一句说明，免得成为「空消息」又被网关拒绝。
      const text = String(typeof msg.content === 'string' ? msg.content : '').trim();
      out.push(new AIMessage({
        content: text || '（这一步的工具调用被中断了，没有执行）',
      }));
    } else {
      // 部分配上：只保留配上那几个，其余摘掉
      out.push(new AIMessage({
        content: typeof msg.content === 'string' ? msg.content : '',
        tool_calls: keepCalls.map((c) => ({ id: c.id, name: c.name, args: c.args, type: 'tool_call' })),
      }));
      for (const c of keepCalls) out.push(matched.get(c.id));
    }

    // 跳过已消费的 tool 消息
    i = j - 1;
  }

  return out;
}

/**
 * 折叠旧工具结果：只保留最近两条，更早的换成占位。
 *
 * 与旧 loop.js 的差异：LangChain 的 ToolMessage.content 可能是数组，
 * 所以这里统一转成 JSON 字符串再判断长度。
 */
  foldToolResults(messages) {
  const idx = [];
  for (let i = 0; i < messages.length; i += 1) {
    if (messages[i]?._getType?.() === 'tool') idx.push(i);
  }
  if (idx.length <= 2) return messages;

  let total = 0;
  for (const i of idx) total += String(messages[i].content ?? '').length;
  if (total <= AGENT_TOOL_BUDGET_CHARS) return messages;

  const out = messages.slice();
  for (const i of idx.slice(0, -2)) {
    if (total <= AGENT_TOOL_BUDGET_CHARS) break;
    const old = String(out[i].content ?? '');
    if (old === FOLDED) continue;
    total -= old.length - FOLDED.length;
    out[i] = new ToolMessage({ content: FOLDED, tool_call_id: out[i].tool_call_id });
  }
  return out;
}

/**
 * 拼「本轮新增」的消息 —— **只含这一条用户输入**，不含历史。
 *
 * 这是 checkpoint 完全接管历史之后的关键约定：
 *   invoke 只传新增消息，LangGraph 的 messagesStateReducer 会把它追加到
 *   上次检查点的 messages 后面。以前每轮都把完整历史（system + 历史 + user）
 *   塞进 invoke，和检查点里的历史叠加，导致 25 条消息里 5 个 SystemMessage，
 *   旧请求里的 tool_calls 也被带进新请求，网关直接 400。
 *
 * 历史 / system prompt 由 agent 节点在首轮注入或按需替换，见 makeAgentNode。
 */
  async buildTurnMessages({ userText, attachments, cfg }) {
    return [this.buildUserMessage(userText, attachments, cfg)];
}

/**
 * 拼 system prompt 的消息。只在「这是一个全新的会话」（检查点里还没有消息）时注入，
 * 之后靠检查点保留，不再重复追加。
 */
  async buildSystemMessage({ site, mode, summary }) {
    const files = mode === 'code' ? await siteService.listSiteFiles(site.id) : [];
    return new SystemMessage(
      promptBuilder.systemPrompt(site, files, { mode, summary, maxSteps: AGENT_MAX_STEPS }),
    );
}

/**
 * 旧接口，保留给可能的调用方。新代码请用 buildTurnMessages + buildSystemMessage。
 * @deprecated
 */
  async buildInitialMessages({ site, cfg, mode, summary, history, userText, attachments }) {
    const files = mode === 'code' ? await siteService.listSiteFiles(site.id) : [];
    const out = [new SystemMessage(promptBuilder.systemPrompt(site, files, { mode, summary, maxSteps: AGENT_MAX_STEPS }))];

    for (const h of promptBuilder.buildHistory(history, cfg, undefined, summary)) {
      out.push(h.role === 'assistant' ? new AIMessage(h.content) : new HumanMessage(h.content));
    }

    out.push(this.buildUserMessage(userText, attachments, cfg));
    return out;
  }
}

export const agentNodeFactory = new AgentNodeFactory();
