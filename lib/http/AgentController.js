// 从 server.js 拆分出来的 AgentController。
import { SITE_MESSAGE_MAX } from '../config.js';
import { siteService } from '../sites.js';
import { snapshotService } from '../agent/snapshot.js';
import { agentToolkit, AGENT_TOOL_NAMES, AgentToolError } from '../agent/tools.js';
import { modelRegistry, MODES } from '../agent/models.js';
import { LlmError } from '../agent/errors.js';
import { agentRunner } from '../agent/loop.js';
import { threadLifecycle } from '../agent/thread-lifecycle.js';
import { historyReader } from '../agent/history.js';
import { threadCompactor } from '../agent/compact.js';
import { attachmentStore, MAX_ATTACHMENTS_PER_MESSAGE, MAX_ATTACHMENT_BYTES } from '../agent/attachments.js';
import { runningRegistry } from '../agent/running.js';
import { taskStore } from '../agent/task.js';

export class AgentController {
constructor({ response, body, auth, sites }) {
  this.response = response;
  this.body = body;
  this.auth = auth;
  this.sites = sites;
}

/** GET /api/sites/:用户名/:站名/messages：工作区对话记录。
 *  不带 ?thread= 时取最近一个会话（兼容老前端），带上就取指定会话。 */
async handleSiteMessagesList(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.sites.ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const threadId = Number(new URL(req.url, 'http://internal').searchParams.get('thread') ?? 0);
  if (threadId) {
    const thread = await siteService.findThread(site.id, threadId);
    if (!thread) {
      this.response.sendJson(res, 404, { ok: false, message: '这个会话不存在' });
      return;
    }
    this.response.sendJson(res, 200, {
      ok: true,
      thread,
      // 历史现在从 LangGraph 检查点读（site_messages 已停用）
      messages: await historyReader.readThreadHistory(site.id, threadId),
    });
    return;
  }

  // 不带 threadId 的老接口：把这个会话的历史都拼出来
  const threads = await siteService.listThreads(site.id).catch(() => []);
  this.response.sendJson(res, 200, {
    ok: true,
    messages: await historyReader.readSiteHistory(site.id, threads.map((t) => t.id)),
  });
}

/**
 * POST /api/sites/:用户名/:站名/messages：发一条消息，触发一轮 agent。
 *
 * 关键设计：**立刻返回 taskId，agent 在后台跑**。
 * 一轮 agent 要 5–60 秒，同步等会把 HTTP 挂住，nginx 一过 proxy_read_timeout 就是 504，
 * 前端还完全不知道结果。改成异步之后，前端能轮询进度、刷新页面回来结果还在。
 *
 * 带 threadId 时消息挂到那个会话上；不带就落到最近一个会话（没有就建一个）。
 */
async handleSiteMessageAdd(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.sites.ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const content = String(body.content ?? '').trim();
  // 只有图没文字是合法的（「看看这个图，照它改」），所以空文字+有图也放行
  const attachIds = Array.isArray(body.attachments)
    ? body.attachments.map(Number).filter((n) => Number.isInteger(n) && n > 0)
    : [];

  if (!content && !attachIds.length) {
    this.response.sendJson(res, 400, { ok: false, message: '说点什么再发送' });
    return;
  }
  if (content.length > SITE_MESSAGE_MAX) {
    this.response.sendJson(res, 413, { ok: false, message: `一条消息最多 ${SITE_MESSAGE_MAX} 字` });
    return;
  }
  if (attachIds.length > MAX_ATTACHMENTS_PER_MESSAGE) {
    this.response.sendJson(res, 413, {
      ok: false,
      message: `一条消息最多带 ${MAX_ATTACHMENTS_PER_MESSAGE} 张图`,
    });
    return;
  }

  let thread;
  if (body.threadId) {
    thread = await siteService.findThread(site.id, Number(body.threadId));
    if (!thread) {
      this.response.sendJson(res, 404, { ok: false, message: '这个会话不存在' });
      return;
    }
  } else {
    thread = await siteService.ensureDefaultThread(site.id);
  }

  // 同一会话不许并发：两轮 agent 同时改同一批文件会互相踩
  const live = await taskStore.findLiveTaskByThread(thread.id);
  if (live) {
    this.response.sendJson(res, 409, {
      ok: false,
      message: '这个对话还在生成中，等它跑完再发下一条',
      taskId: live.id,
    });
    return;
  }

  // 选哪个模型：会话记的优先，没记过才用后台设的默认模型。
  //
  // **不做静默降级**：会话记的模型如果被停用 / 删掉 / key 失效，直接报错让用户
  // 自己在下拉框里换一个。理由是悄悄换模型会让人以为自己还在用某个模型，
  // 排查问题时完全看不出真实情况（比如「我明明用的 Claude」）。
  let modelId = thread.model || null;
  if (!modelId) modelId = modelRegistry.defaultModelId();

  const cfg = modelId ? modelRegistry.resolveModel(modelId) : null;
  if (!cfg) {
    this.response.sendJson(res, 503, {
      ok: false,
      message: modelId
        ? `这个对话选的模型「${modelId}」已经不存在了，请在顶部换成别的模型再发。`
        : '还没有可用的模型。请让管理员在后台「模型配置」里添加一个模型。',
      code: 'NO_MODEL',
    });
    return;
  }
  if (!cfg.enabled) {
    this.response.sendJson(res, 503, {
      ok: false,
      message: `模型「${cfg.label}」已被管理员停用，请在顶部换成别的模型再发。`,
      code: 'MODEL_DISABLED',
    });
    return;
  }
  if (!modelRegistry.modelApiKey(cfg)) {
    this.response.sendJson(res, 503, {
      ok: false,
      message: `模型「${cfg.label}」没有配置 API Key，请让管理员在后台补上。`,
      code: 'NO_KEY',
    });
    return;
  }
  if (!cfg.supportsTools) {
    this.response.sendJson(res, 400, {
      ok: false,
      message: `模型「${cfg.label}」不支持工具调用，没法替你改文件`,
      code: 'NO_TOOLS',
    });
    return;
  }

  try {
    await taskStore.assertDailyQuota(user.id);
  } catch (err) {
    this.response.sendJson(res, 429, { ok: false, message: err.message, code: err.code });
    return;
  }

  // 用户消息不再写 site_messages（那张表已停用）。
  // 它会作为本轮的新增消息进 LangGraph，被检查点自动持久化。
  // 但接口返回体里还要带这条消息给前端做乐观更新，所以这里造一个等价的。
  const mine = {
    id: `local-${Date.now()}`,
    role: 'user',
    content,
    attach_ids: attachIds.join(','),
    created_at: new Date().toISOString(),
  };

  // 图片本体在后台任务里再读（这里少一次大 BLOB 查询）
  const attachments = attachIds.length
    ? await attachmentStore.loadAttachmentBytes(site.id, attachIds)
    : [];

  const taskId = await taskStore.createTask({
    siteId: site.id,
    threadId: thread.id,
    userId: user.id,
    model: modelId,
    // 用户输入和附件都记在任务行上 —— 刷新后靠它画用户气泡，
    // 不再去检查点里捞（那条路要靠内容匹配，中断轮必然对不上）。
    userText: content,
    attachIds,
  });

  // 后台跑，不阻塞响应
  setImmediate(() => {
    this.runAgentTask({
      taskId,
      cfg,
      site,
      userId: user.id,
      threadId: thread.id,
      mode: modelRegistry.canonicalMode(thread.mode),
      userText: content,
      attachments,
    })
      .catch((err) => console.error('[agent-task]', err));
  });

  this.response.sendJson(res, 202, {
    ok: true,
    taskId,
    threadId: thread.id,
    user: mine,
    model: { id: modelId, label: cfg.label, model: cfg.model },
    // 当前模型看不了图时提早提示，别等模型说「我看不到」
    vision: Boolean(cfg.supportsVision),
    imageCount: attachments.length,
  });
}

/**
 * 后台跑一轮 agent：写进度 → 跑循环 → 落库结果。
 *
 * 这里要把所有异常都兜住 —— 它在 setImmediate 里跑，抛出去没人接，
 * 任务会永远卡在 running，前端就一直转圈。
 */
async runAgentTask({
  taskId, cfg, site, userId, threadId, mode = 'code', userText, attachments = [],
}) {
  const progress = [];
  /**
   * 细粒度事件流（前端渲染「执行过程」用）：
   *   turn_start / llm_start / reasoning_delta / tool_start / tool_end / retry / step_end / turn_end
   */
  const events = [];
  /** 思考内容缓冲：模型的 reasoning 增量先拼在这里，再按「未落库的部分」切成事件 */
  let reasoningBuf = '';
  /** reasoningBuf 里已经落过库的字符数 —— 只追加它之后的新内容，避免重复 */
  let reasoningFlushed = 0;
  let lastReasonFlush = 0;
  /**
   * 正文（模型对用户说的话）缓冲 + 游标。
   *
   * 为什么要单独记一份：正文以前只累加进 `streamed`（最后写 agent_tasks.result），
   * 于是「模型每一步说的那句过渡话」在事件流里完全不存在 —— 面板只能显示
   * 「思考 + 工具」，看不到「我先看一下…」「现在改成亮色…」这些话。
   * 把它们也做成事件，前端才能按时间顺序把 思考 / 说话 / 工具 穿插起来。
   */
  let textBuf = '';
  let textFlushed = 0;
  let lastTextFlush = 0;
  /** 已经写进 agent_task_events 的事件条数（数组下标游标） */
  let appendedCount = 0;
  /** 下一次 appendEvents 用的起始 seq（因为 INSERT IGNORE，撞号不会报错但会丢行，必须自己维护） */
  let eventSeq = 1;
  // 登记取消句柄：用户点「停止」时由 /cancel 接口触发这个 signal
  const signal = runningRegistry.register(taskId);

  // 流式文本缓冲：模型逐字吐出来时先攒在这里，节流写库。
  // 每来一个字就写库会把 agent_tasks 表写热（一次回复上千个字 = 上千次 UPDATE）。
  // 250ms 是折中：再快对 MySQL 不友好，再慢前端看起来就「一段一段跳」。
  // 前端轮询间隔配成 300ms，两者错开一点，体感更接近逐字。
  let streamed = '';
  let lastFlush = 0;
  const FLUSH_MS = 250;
  const flushPartial = (force = false) => {
    const now = Date.now();
    if (!force && now - lastFlush < FLUSH_MS) return;
    lastFlush = now;
    taskStore.updatePartial(taskId, streamed).catch(() => {});
  };

  /**
   * 把事件流写库。
   *
   * 双写：
   *   1. updateProgress → agent_tasks.events（整包快照，v1 回退用）
   *   2. appendEvents   → agent_task_events（只追加，v2 主路径）
   *
   * 第 2 条是这次改造的重点：老路径每次都要重写整包 JSON，越跑越慢、
   * 还要截断（截断会切坏结构）。新路径只写「这轮新增的几条」。
   */
  const pushEvents = (id, list) => {
    taskStore.updateProgress(id, events.length, progress, list).catch(() => {});

    // 只追加还没写过的部分：eventSeq 是「下一条该用的 seq」
    if (list.length > appendedCount) {
      const fresh = list.slice(appendedCount);
      appendedCount = list.length;

      // **seq 必须在这里同步预留，不能在 then 回调里才加。**
      //
      // 踩过的坑：原来写的是
      //     appendEvents(id, fresh, eventSeq).then(next => { eventSeq = next })
      // 看起来没问题，但 pushEvents 是**同步连续调用**的（一个工具跑完会接连
      // 触发 tool_end、step_end、turn_end，中间没有 await）。第二次调用时
      // 第一次的 Promise 还没 resolve，eventSeq 仍是旧值 —— 于是两批事件
      // 用了重叠的 seq，INSERT IGNORE 把后写的那批**整行静默丢弃**。
      // 症状就是：库里 tool_start 有 5 条、tool_end 只剩 2 条，
      // 界面上工具行有「开始」没有「结果」，看着像「思维链丢了」。
      const startSeq = eventSeq;
      eventSeq = startSeq + fresh.length;   // 先占位，且是同步的
      taskStore.appendEvents(id, fresh, startSeq)
        .catch(() => { /* 事件写失败不能影响生成 */ });
    }
  };

  /**
   * 把「还没落库的思考增量」追加成事件。
   *
   * **每次调用都 push 一条新事件，绝不原地修改已有事件。**
   *
   * 这里踩过一个非常隐蔽的坑（2026-11）：
   *   为了少写几行，曾经把新增量 `+=` 到数组末尾已有的事件对象上。
   *   但 pushEvents 的增量游标是按**数组长度**算的：
   *       const fresh = list.slice(appendedCount);
   *       appendedCount = list.length;
   *   原地修改后长度不变 → pushEvents 认为「没有新事件」→ **一个字节都不写**。
   *   症状：库里只剩第一次 push 的那 2–3 个字，而内存和日志里是全的，
   *   用户看到的就是「思考内容怎么缺了」。
   *
   *   想用 pop+push 或退游标来救都⾏不通：appendEvents 是 INSERT IGNORE
   *   按 (task_id, seq) 写的，重写会换 seq 造成重复行。
   *
   * 写入频率用**节流**控制，而不是靠合并：
   *   250ms 一次 ≈ 每秒 4 条，一段 20 秒的思考约 80 条事件，
   *   完全可接受，也不再需要合并那套容易出错的逻辑。
   *
   * @param {boolean} force 强制刷（工具开始/结束时用，保证顺序边界清晰）
   */
  const flushReasoning = (force = false) => {
    if (reasoningBuf.length <= reasoningFlushed) return;
    const now = Date.now();
    if (!force && now - lastReasonFlush < FLUSH_MS) return;

    const delta = reasoningBuf.slice(reasoningFlushed);
    reasoningFlushed = reasoningBuf.length;
    lastReasonFlush = now;

    // 单条别太大：8KB 切一段，避免一条事件撑爆行
    const CHUNK = 8000;
    for (let i = 0; i < delta.length; i += CHUNK) {
      events.push({ type: 'reasoning_delta', text: delta.slice(i, i + CHUNK), at: now });
    }
  };

  /**
   * 把「还没落库的正文增量」追加成 text 事件。
   *
   * 和 flushReasoning 的区别：正文是**给用户看的话**，不是内心戏。
   * 前端据此在时间线里插一段正常颜色的段落，读起来就是
   * 「想了 → 说了 → 做了 → 又想了 → 又说了」。
   *
   * @param {boolean} force 强制刷（工具开始/轮次结束时用，保证顺序边界清晰）
   */
  const flushText = (force = false) => {
    if (textBuf.length <= textFlushed) return;
    const now = Date.now();
    if (!force && now - lastTextFlush < FLUSH_MS) return;

    const delta = textBuf.slice(textFlushed);
    textFlushed = textBuf.length;
    lastTextFlush = now;

    const CHUNK = 8000;
    for (let i = 0; i < delta.length; i += CHUNK) {
      events.push({ type: 'text', text: delta.slice(i, i + CHUNK), at: now });
    }
  };

  /**
   * **统一的落库调度**：永远按「思考 → 正文」的固定顺序刷。
   *
   * 为什么必须统一（这是本地代码引入错序的第二个根源）：
   *   flushReasoning 和 flushText 各有一个 250ms 的节流计时器，
   *   两者**独立触发**。思考往往比正文早开始几百毫秒，
   *   于是可能出现「思考的剩余部分」比「正文」晚一个周期才落：
   *       t=0   R1 落
   *       t=120 T1 落
   *       t=250 R2 落     ← 顺序变成 R1 T1 R2，界面就是「想/说/想」
   *
   *   上游网关本身是「整段思考推完才推正文」（实测确认），
   *   所以只要我们**每次都先把思考刷完再刷正文**，落库顺序就和上游一致。
   *
   * @param {boolean} force 是否忽略节流立即刷（工具/轮次边界用）
   */
  const flushBoth = (force = false) => {
    flushReasoning(force);
    flushText(force);
  };

  try {
    await taskStore.markRunning(taskId);

    // 历史不再从 site_messages 读 —— 检查点是唯一来源，
    // runAgent 只传本轮新增消息，历史靠 checkpointer 自动追加。
    //
    // 压缩（compact）仍然保留：它把很久以前的对话压成摘要，
    // 由 agent 节点在需要时注入 system prompt。这里只负责「要不要压」和取摘要。

    // 会话太长就先压一次（超出阈值才真的调模型，否则这行几乎零开销）
    let summary = '';
    try {
      const compactResult = await threadCompactor.compactThread({ threadId, rows: await historyReader.readThreadHistory(site.id, threadId) });
      if (compactResult.compacted) {
        summary = compactResult.summary;
        console.log(
          `[compact] thread=${threadId} 压了 ${compactResult.compactedCount} 条，`
          + `${compactResult.beforeTokens} → ${compactResult.summaryTokens} token`,
        );
      }
    } catch (err) {
      // 压缩失败不影响这一轮
      console.error('[compact]', err?.message ?? err);
    }
    // 压缩后重新取一次摘要（compactThread 成功时已经写库了）
    if (!summary) {
      const st = await threadCompactor.getThreadSummary(threadId);
      summary = st.summary;
    }

    const result = await agentRunner.runAgent({
      cfg,
      site,
      userId,
      userText,
      mode,
      attachments,
      summary,
      signal,
      // 传给 LangGraph 当 checkpoint 的 thread_id：同一会话共一条检查点链，
      // 崩溃后能用同一个 threadId 续跑
      threadId,
      // 流式：正文和思考分开落库。
      // 思考内容不混进正文（否则最终回复里会掺进模型的内心戏），
      // 而是单独攒一份，按增量切成 reasoning_delta 事件给前端折叠显示。
      //
      // 正文（text）也做成事件 —— 模型每一步都会对用户说一句过渡话
      //（"我先看一下…" / "现在改成亮色…"），这些话串起整个执行过程。
      // 以前它们只进 agent_tasks.result，面板里看不到，时间线是断的。
      onDelta: (text, kind) => {
        if (kind === 'reasoning') {
          reasoningBuf += text;
          // 思考**立即落库，不节流**。
          //
          // 为什么要去掉节流（2026-11 实测后改）：
          //   以前思考也用 250ms 节流，结果 reasoning 被切成「前半段 / ... 后半段」
          //   两次落库。而正文往往在这两次之间开始到达，最终顺序变成
          //       R(前半) → T → R(后半)
          //   这正是界面上「半句话 / 一段思考 / 另外半句」的成因。
          //
          //   上游网关本身是「整段思考推完才推正文」（实测 401 次 onDelta
          //   的原始顺序是纯 R → T，没有交错），所以只要思考一到就落，
          //   正文自然不会插到它中间。
          //
          //   写入频率：思考是 token 级推送，这里每个 chunk 都会落一次。
          //   pushEvents 本身有 appendEvents 的批量 INSERT，且失败静默，
          //   实测开销可接受（一轮通常几百次，每次一行）。
          flushBoth(true);
          pushEvents(taskId, events);
          return;
        }
        streamed += text;
        textBuf += text;
        // 正文保持节流（250ms）：它比思考长得多，逐 token 落库没必要。
        // 走 flushBoth 是为了顺带把任何漏网的思考先刷出去（顺序保险）。
        if (textBuf.length > textFlushed) {
          flushBoth(false);
          pushEvents(taskId, events);
        }
        flushPartial();
      },
      onStep: (step) => {
        // 保留老的 summary 数组（兼容老前端 + 用于版本标签里的「改了 N 处」）
        progress.push({
          name: step.name,
          ok: step.ok,
          path: step.path,
          error: step.error,
          at: Date.now(),
        });
        // 开始调工具了，说明这一轮的「说话」部分告一段落：立刻落一次
        flushPartial(true);
        // 思考和正文都要在工具之前落完，保证「先想、再说、再做」的顺序不乱
        flushBoth(true);
        // 进度写库失败不能影响主流程，吞掉
        taskStore.updateProgress(taskId, step.step, progress, events).catch(() => {});
      },
      // 细粒度事件流：前端渲染成可折叠的「执行过程」
      onEvent: (event) => {
        // 工具事件是天然的「顺序边界」：落它之前先把攒着的思考和正文刷出去，
        // 否则会出现「工具结果排在思考前面」这种顺序错乱。
        //
        // turn_end 必须算边界：它一旦进数组，deriveTrace 就认为这一轮结束了。
        // 要是之后还追加 reasoning_delta，那截思考会被算成「下一轮」——
        // 界面上会凭空多出一个只有思考内容、没有任何工具的空轮。
        if (event.type === 'tool_start' || event.type === 'tool_end'
          || event.type === 'retry' || event.type === 'llm_start'
          || event.type === 'turn_end') {
          flushBoth(true);
        }
        events.push(event);
        // 工具跑完/模型开始思考/重试，都是值得立刻刷新的节点
        pushEvents(taskId, events);
      },
    });

    // 收尾：最后一段思考和正文（可能还没节流出去）必须落库，否则刷新后少一截
    flushBoth(true);
    pushEvents(taskId, events);

    // 记一个版本（状态点）。语义是「改完之后的样子」，所以必须在循环结束后记。
    // 被用户中断时也要记 —— 中断前已经改的文件必须能回滚/能再看到。
    const changed = result.toolCalls.filter((t) => t.ok).length;
    let saved = null;
    if (changed > 0) {
      saved = await snapshotService.commitVersion({
        siteId: site.id,
        threadId,
        label: result.abortedByUser
          ? `已停止 · 改了 ${changed} 处`
          : `${cfg.label} · 改了 ${changed} 处`,
      }).catch(() => null);
    }

    const replyText = result.text;

    // 回复不再写 site_messages —— agent 的 AIMessage 已经由检查点持久化。
    // 任务表和检查点各管一摊：任务表给前端轮询进度，检查点给历史和恢复。
    const reply = { id: `task-${taskId}`, role: 'agent', content: replyText };

    if (result.abortedByUser) {
      await taskStore.cancelTask(taskId, { text: replyText, steps: progress });
    } else {
      await taskStore.finishTask(taskId, { text: replyText, steps: progress, usage: result.usage });
    }

    // 版本没存成（超上限）时，得让用户知道「这次改没有版本可回退」，
    // 同时把当前状态标成「已修改」，界面上不会假装它还等于某个版本。
    if (saved && saved.skipped) {
      await snapshotService.markDirty(site.id).catch(() => {});
      // 这条提醒只走任务表（前端从 task.text 能看到），不进检查点
      console.warn('[agent] 版本未保存:', saved.reason);
    }

    return { reply, saved };
  } catch (err) {
    const message = err instanceof LlmError
      ? `${err.message}${err.detail ? `（${String(err.detail).slice(0, 120)}）` : ''}`
      : (err?.message || '生成失败了');

    console.error('[agent-task]', taskId, err?.code ?? '', message);

    // 失败给用户一句人话：进任务表，前端从 task.error 显示
    await taskStore.failTask(taskId, message, progress).catch(() => {});
  } finally {
    // 不管什么结局都要摘掉取消句柄，否则 Map 会一直涨
    runningRegistry.unregister(taskId);
  }
}

/**
 * POST /api/agent/tasks/:id/cancel：停止一轮正在跑的 agent。
 *
 * 只置取消信号，不直接改数据库状态 —— 真正的收尾（存快照、写回复、标状态）
 * 由 runAgentTask 在循环跳出后完成，那样才能保证「已改的文件有快照」。
 */
async handleAgentTaskCancel(req, res, [taskId]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const row = await taskStore.findTask(taskId);
  if (!row) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个任务（可能已经过期）' });
    return;
  }
  if (row.user_id !== user.id && !user.isAdmin) {
    this.response.sendJson(res, 403, { ok: false, message: '不能操作别人的任务' });
    return;
  }

  if (row.status !== 'queued' && row.status !== 'running') {
    this.response.sendJson(res, 409, {
      ok: false,
      message: '这个任务已经结束了',
      status: row.status,
    });
    return;
  }

  const outcome = runningRegistry.cancel(taskId);
  if (outcome === 'not-running') {
    // 任务在库里是 running，但内存里没有句柄：通常是进程重启后的残留。
    // 直接标成已取消，免得前端一直轮询。
    await taskStore.cancelTask(taskId, { text: '这个任务已经中断了' }).catch(() => {});
    this.response.sendJson(res, 200, { ok: true, status: 'cancelled', note: '任务已中断' });
    return;
  }

  this.response.sendJson(res, 200, { ok: true, status: 'cancelling' });
}

/** 把「会话不存在 / 不属于这个站」统一成一次 404。 */
async threadOrRespond(res, site, threadId) {
  const thread = await siteService.findThread(site.id, Number(threadId));
  if (!thread) {
    this.response.sendJson(res, 404, { ok: false, message: '这个会话不存在' });
    return null;
  }
  return thread;
}

/** GET /api/sites/:u/:n/threads：列出一个草稿的全部会话。 */
async handleThreadsList(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.sites.ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const threads = await siteService.listThreads(site.id);
  this.response.sendJson(res, 200, { ok: true, threads });
}

/** POST /api/sites/:u/:n/threads：新建会话（title / model 都可选）。 */
async handleThreadCreate(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.sites.ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const title = String(body.title ?? '').trim().slice(0, 120);
  // 模型 id 归一化：老前端可能传 'fast' 这类别名，统一存成真实 id
  const model = modelRegistry.canonicalModelId(String(body.model ?? '').trim()) ?? '';
  const mode = modelRegistry.canonicalMode(String(body.mode ?? '').trim());
  const thread = await siteService.createThread(site.id, { title, model, mode });

  this.response.sendJson(res, 201, { ok: true, thread });
}

/** PUT /api/sites/:u/:n/threads/:id：改标题 / 换模型 / 换模式。 */
async handleThreadUpdate(req, res, [username, name, id]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.sites.ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const thread = await this.threadOrRespond(res, site, id);
  if (!thread) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const patch = {};
  if (body.title !== undefined) {
    const title = String(body.title).trim().slice(0, 120);
    if (!title) {
      this.response.sendJson(res, 400, { ok: false, message: '标题不能是空的' });
      return;
    }
    patch.title = title;
  }
  if (body.model !== undefined) {
    const model = modelRegistry.canonicalModelId(String(body.model).trim());
    if (!model) {
      this.response.sendJson(res, 400, { ok: false, message: '没有这个模型' });
      return;
    }
    patch.model = model;
  }
  if (body.mode !== undefined) {
    const raw = String(body.mode).trim();
    if (!MODES[raw]) {
      this.response.sendJson(res, 400, { ok: false, message: '模式只能是 chat 或 code' });
      return;
    }
    patch.mode = raw;
  }

  await siteService.updateThread(thread.id, patch);
  this.response.sendJson(res, 200, { ok: true, thread: await siteService.findThread(site.id, thread.id) });
}

/**
 * POST /api/sites/:u/:n/threads/:id/compact：手动重新压缩这个会话。
 *
 * 自动压缩是在每轮对话开始时按水位线触发的；这个接口给用户一个「立即整理」的按钮，
 * 也可以用来在我调完 prompt 之后重新生成摘要。
 */
async handleThreadCompact(req, res, [username, name, id]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.sites.ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const thread = await this.threadOrRespond(res, site, id);
  if (!thread) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  // reset=true 表示先清掉旧摘要重新压（用户觉得摘要不准时用）
  if (body.reset === true) await threadCompactor.clearThreadSummary(thread.id);

  try {
    const rows = await historyReader.readThreadHistory(site.id, thread.id);
    const result = await threadCompactor.compactThread({ threadId: thread.id, rows });
    this.response.sendJson(res, 200, { ok: true, ...result });
  } catch (err) {
    console.error('[compact-manual]', err);
    this.response.sendJson(res, 500, { ok: false, message: err.message || '压缩失败' });
  }
}

/** DELETE /api/sites/:u/:n/threads/:id：删会话，消息跟着级联删。 */
async handleThreadDelete(req, res, [username, name, id]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.sites.ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const thread = await this.threadOrRespond(res, site, id);
  if (!thread) return;

  // 删会话要连 LangGraph 的检查点一起清 —— 检查点表没有外键，不显式清会留孤儿行
  await threadLifecycle.deleteThreadWithCheckpoints(site.id, thread.id);
  this.response.sendJson(res, 200, { ok: true });
}

/** GET /api/sites/:u/:n/threads/:id/messages：指定会话的消息。 */
async handleThreadMessages(req, res, [username, name, id]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.sites.ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const thread = await this.threadOrRespond(res, site, id);
  if (!thread) return;

  // 历史从检查点读。检查点不存附件 id（图片只在当轮发给模型，不进长期历史），
  // 所以 attach_ids 统一给空串，下面的附件补全逻辑自然跳过。
  const messages = (await historyReader.readThreadHistory(site.id, thread.id)).map((m) => ({
    ...m,
    attach_ids: '',
  }));

  // 把 attach_ids 拆成数组并补上图片元信息（不含字节，前端按 id 单独取图）。
  // 一次批量查，避免每条消息一个查询。
  const allIds = [...new Set(
    messages.flatMap((m) => String(m.attach_ids || '').split(',').filter(Boolean).map(Number)),
  )];
  const metas = allIds.length ? await attachmentStore.listAttachmentMeta(site.id, allIds) : [];
  const metaById = new Map(metas.map((m) => [Number(m.id), m]));

  // 把这一轮轮的执行过程（思考 / 工具调用 / 耗时）一起带回去。
  // 前端靠它重建「已完成 · N 步操作」那个折叠面板 —— 以前只有轮询时才有，
  // 刷新一次就全丢了（用户报的问题）。
  //
  // 事件不再从 agent_tasks.events 里读（那一列是整包快照，可能被截坏），
  // 改成批量查 agent_task_events，查不到再回退 v1。一次查询，避免 N+1。
  const taskRows = await taskStore.listTasksByThread(thread.id);
  const eventsByTask = await taskStore.loadEventsForTasks(taskRows);

  // 任务上的图片也要补元信息：任务行自带「用户气泡」所需的一切，
  // 所以附件 id 得在这里一起解析，不能再靠 messages 那条路。
  const taskAttachIds = [...new Set(
    taskRows.flatMap((r) => String(r.attach_ids || '').split(',').filter(Boolean).map(Number)),
  )];
  const taskMetas = taskAttachIds.length ? await attachmentStore.listAttachmentMeta(site.id, taskAttachIds) : [];
  const taskMetaById = new Map(taskMetas.map((m) => [Number(m.id), m]));

  // 诊断：老任务没有 user_text，刷新后只能画「面板 + 回复气泡」（没有用户气泡）。
  // 这是**预期行为**（存量数据不迁移），但量大的话值得留一条日志。
  if (taskRows.length) {
    const legacy = taskRows.filter((r) => r.user_text == null).length;
    if (legacy > 0) {
      console.warn(
        `[agent] thread=${thread.id} 有 ${legacy}/${taskRows.length} 条老任务没有 user_text，`
        + '刷新后这些轮次不显示用户气泡（新任务不受影响）',
      );
    }
  }

  this.response.sendJson(res, 200, {
    ok: true,
    thread,
    messages: messages.map((m) => {
      const ids = String(m.attach_ids || '').split(',').filter(Boolean).map(Number);
      return {
        ...m,
        attachIds: ids,
        attachments: ids.map((id) => metaById.get(id)).filter(Boolean),
      };
    }),
    // 任务侧现在是**自足**的：每条任务自带 userText / attachIds / text / view，
    // 前端按任务顺序渲染即可，不需要再和 messages 做内容配对。
    tasks: taskRows.map((row) => {
      const task = taskStore.publicTask(row, eventsByTask.get(row.id) ?? null);
      // 真正取图走 GET /attachments/:id，这里只给元信息（不含字节）
      task.attachments = (task.attachIds ?? [])
        .map((id) => taskMetaById.get(id))
        .filter(Boolean);
      return task;
    }),
  });
}

/**
 * POST /api/sites/:u/:n/attachments?threadId=
 * 上传一张图（原始二进制），返回 attachment id。
 *
 * 用原始字节而不是 multipart：前端用 File.arrayBuffer() 直接发，
 * 不需要引 multipart 解析库（本项目零依赖）。
 */
async handleAttachmentUpload(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.sites.ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const threadIdRaw = new URL(req.url, 'http://internal').searchParams.get('threadId');
  let threadId = null;
  if (threadIdRaw) {
    const thread = await siteService.findThread(site.id, Number(threadIdRaw));
    if (!thread) {
      this.response.sendJson(res, 404, { ok: false, message: '这个会话不存在' });
      return;
    }
    threadId = thread.id;
  }

  // 图片比文本大，单独放宽上限（单张 20 MB，见 lib/config.js）。
  // 前端会先归一化到长边 2048（约 300 KB）再传，所以走不到这个上限；
  // 放宽到 20 MB 是为了「用户从手机直接拖原图」时不至于被一句 4 MB 挡在门外。
  const bytes = await this.body.readFileBody(req, res, MAX_ATTACHMENT_BYTES);
  if (!bytes) return;
  if (!bytes.length) {
    this.response.sendJson(res, 400, { ok: false, message: '图片是空的' });
    return;
  }

  try {
    const saved = await attachmentStore.saveAttachment({
      siteId: site.id,
      threadId,
      userId: user.id,
      bytes,
    });
    this.response.sendJson(res, 201, { ok: true, attachment: saved });
  } catch (err) {
    if (err.code === 'BAD_IMAGE' || err.code === 'IMAGE_TOO_LARGE'
        || err.code === 'IMAGE_TOO_MANY_PIXELS') {
      this.response.sendJson(res, 400, { ok: false, message: err.message, code: err.code });
      return;
    }
    if (err.code === 'ATTACH_QUOTA_EXCEEDED') {
      this.response.sendJson(res, 413, {
        ok: false,
        message: err.message,
        code: err.code,
        used: err.used,
        limit: err.limit,
      });
      return;
    }
    throw err;
  }
}

/** GET /api/sites/:u/:n/attachments/:id：取图片本体（前端 <img src> 用）。 */
async handleAttachmentGet(req, res, [username, name, id]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.sites.ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const row = await attachmentStore.getAttachment(site.id, Number(id));
  if (!row) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这张图' });
    return;
  }

  const buf = Buffer.from(row.bytes);
  res.writeHead(200, {
    'Content-Type': row.mime,
    'Content-Length': buf.length,
    // 图片是不可变的（id 唯一），可以长缓存
    'Cache-Control': 'private, max-age=86400, immutable',
    'X-Content-Type-Options': 'nosniff',
    // 用户的图，别让 CDN / 代理缓存
    'Content-Disposition': 'inline',
  });
  res.end(buf);
}

/**
 * GET /api/sites/:u/:n/versions：版本列表 + 当前指针。
 * 返回 { current: {seq, dirty}, versions: [{seq, label, kind, size, createdAt}] }
 */
async handleVersionsList(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.sites.ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const { current, versions } = await snapshotService.listVersions(site.id);
  this.response.sendJson(res, 200, { ok: true, current, versions });
}

/**
 * POST /api/sites/:u/:n/versions/:seq/restore：把文件恢复到某一版。
 *
 * 语义（用户确认过）：回滚**不产生新编号**，只是把当前指针指回去。
 * 列表里 1/2/3/4 原样保留，当前版本栏变成 2。
 */
async handleVersionRestore(req, res, [username, name, seq]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.sites.ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  try {
    const result = await snapshotService.restoreVersion(site.id, Number(seq));
    this.response.sendJson(res, 200, { ok: true, ...result });
  } catch (err) {
    if (err.code === 'NOT_FOUND') {
      this.response.sendJson(res, 404, { ok: false, message: '没有这个版本' });
      return;
    }
    console.error('[version-restore]', err);
    this.response.sendJson(res, 500, { ok: false, message: err.message || '恢复失败' });
  }
}

/** GET /api/agent/tools：agent 能用哪些工具 + 可用模型清单。 */
async handleAgentTools(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const defaultModel = modelRegistry.defaultModelId();
  const models = await modelRegistry.publicModelList(defaultModel);

  this.response.sendJson(res, 200, {
    ok: true,
    tools: agentToolkit.toolCatalog(),
    // 接入模型时直接把这个塞进请求体的 tools 字段
    schemas: agentToolkit.toolSchemas(),
    names: AGENT_TOOL_NAMES,
    // 模型清单只给 id / 名字 / 能力，**绝不带 key 和 baseURL**
    models,
    defaultModel,
    // 模式清单：chat（只回答） / code（能改文件）
    modes: modelRegistry.publicModeList(),
    // 一个都没有说明还没配 key，前端据此把输入框改成「未接模型」状态
    ready: Boolean(defaultModel),
  });
}

/** GET /api/agent/tasks/:id：轮询一轮 agent 的进度和结果。 */
async handleAgentTask(req, res, [taskId]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const row = await taskStore.findTask(taskId);
  if (!row) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这个任务（可能已经过期）' });
    return;
  }
  // 只能看自己的任务
  if (row.user_id !== user.id && !user.isAdmin) {
    this.response.sendJson(res, 403, { ok: false, message: '不能看别人的任务' });
    return;
  }

  // 事件优先从 agent_task_events（v2，只追加、不会被截坏）读，
  // 读不到再回退 agent_tasks.events（v1，老任务）。见 loadTaskEvents 的注释。
  const events = await taskStore.loadTaskEvents(row);
  this.response.sendJson(res, 200, { ok: true, task: taskStore.publicTask(row, events) });
}

/**
 * POST /api/sites/:u/:n/agent/tool：手动执行一个工具（不经过模型）。
 *
 * 这条接口的用途有两个，都很实际：
 *   1. 接模型之前，用它验证工具本身对不对（改文件、看快照、回滚）；
 *   2. 前端以后要做「手动操作」按钮时，直接复用同一套工具实现。
 * 它和 agent 循环走的是**完全相同的代码路径**，所以验证过就等于 agent 的工具有效。
 */
async handleAgentToolRun(req, res, [username, name]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const site = await this.sites.ownDraftOrRespond(req, res, user, username, name);
  if (!site) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  const toolName = String(body.tool ?? '').trim();
  const args = body.args && typeof body.args === 'object' ? body.args : {};
  if (!AGENT_TOOL_NAMES.includes(toolName)) {
    this.response.sendJson(res, 400, {
      ok: false,
      message: `没有这个工具：${toolName}。可用：${AGENT_TOOL_NAMES.join(', ')}`,
    });
    return;
  }

  const threadId = body.threadId ? Number(body.threadId) : null;
  const thread = threadId ? await siteService.findThread(site.id, threadId) : null;

  try {
    const result = await agentToolkit.runAgentTool(toolName, args, {
      siteId: site.id,
      userId: user.id,
    });
    // 手工执行工具也是「一次改动」：记一个版本，历史里能看到
    const version = await snapshotService.commitVersion({
      siteId: site.id,
      threadId: thread ? thread.id : null,
      label: `手动执行 ${toolName}`,
    }).catch(() => null);
    this.response.sendJson(res, 200, { ok: true, tool: toolName, result, version });
  } catch (err) {
    if (err instanceof AgentToolError) {
      this.response.sendJson(res, 400, { ok: false, message: err.message });
      return;
    }
    console.error('[agent-tool]', err);
    this.response.sendJson(res, 500, { ok: false, message: err.message || '工具执行失败' });
  }
}
}
