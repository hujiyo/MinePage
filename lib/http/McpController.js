// 从 server.js 拆分出来的 McpController。
import { mcpServer } from '../mcp/server.js';
import { mcpTokens } from '../mcp/tokens.js';

export class McpController {
constructor({ response, body, auth }) {
  this.response = response;
  this.body = body;
  this.auth = auth;
}

/**
 * MCP 的 HTTP 入口。协议本身在 lib/mcp/server.js 里，这里只做路由。
 * 密钥走 Authorization: Bearer / ?key= / /mcp/<key> 三选一，与登录 Cookie 无关。
 */
async handleMcpPost(req, res) {
  await mcpServer.handleMcp(req, res, '');
}

async handleMcpPostWithKey(req, res, [key]) {
  await mcpServer.handleMcp(req, res, key);
}

/** 密钥管理：走登录态，和 MCP 运行时那条 API key 路径互不相交。 */
async handleMcpTokenList(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  this.response.sendJson(res, 200, { ok: true, tokens: await mcpTokens.listMcpTokens(user.id) });
}

async handleMcpTokenCreate(req, res) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  const body = await this.body.readBody(req, res);
  if (!body) return;

  try {
    const { token, record } = await mcpTokens.createMcpToken(user.id, body.label);
    // 明文只在这里出现一次，库里存的是 sha256
    this.response.sendJson(res, 201, { ok: true, token, record });
  } catch (err) {
    if (err.code === 'BAD_LABEL') {
      this.response.sendJson(res, 400, { ok: false, message: err.message });
      return;
    }
    if (err.code === 'TOO_MANY_TOKENS') {
      this.response.sendJson(res, 409, { ok: false, message: err.message });
      return;
    }
    throw err;
  }
}

async handleMcpTokenRevoke(req, res, [id]) {
  const user = await this.auth.requireLogin(req, res);
  if (!user) return;

  if (await mcpTokens.revokeMcpToken(user.id, id) === 0) {
    this.response.sendJson(res, 404, { ok: false, message: '没有这把密钥' });
    return;
  }

  this.response.sendJson(res, 200, { ok: true, id: Number(id) });
}
}
