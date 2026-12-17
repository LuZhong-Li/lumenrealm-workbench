import { createContext } from './context.ts';
import { callTool, getToolCatalog } from './mcp/tools.ts';
import { loadConfig } from './config.ts';
import http from 'node:http';

type JsonRpcReq = { jsonrpc?: string; id?: string | number | null; method?: string; params?: any };
const write = (msg: unknown) => process.stdout.write(JSON.stringify(msg) + '\n');
const result = (id: any, value: unknown) => ({ jsonrpc: '2.0', id, result: value });
const err = (id: any, code: number, message: string, data?: unknown) => ({ jsonrpc: '2.0', id, error: { code, message, data } });

async function handle(ctx: ReturnType<typeof createContext>, req: JsonRpcReq) {
  const id = req.id ?? null;
  const method = req.method ?? '';
  try {
    if (method === 'initialize') return result(id, { protocolVersion: '2024-11-05', serverInfo: { name: 'lumenrealm-mcp', version: '0.3.0' }, capabilities: { tools: {} } });
    if (method === 'notifications/initialized' || method === 'ping') return id === null ? null : result(id, {});
    if (method === 'tools/list') return result(id, { tools: getToolCatalog().map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) });
    if (method === 'tools/call') {
      const name = String(req.params?.name ?? '');
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      const data = await callTool(ctx, name, args);
      return result(id, { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data, isError: false });
    }
    if (id === null) return null;
    return err(id, -32601, 'Method not found: ' + method);
  } catch (e: any) {
    return err(id, -32000, e?.message ?? String(e), { status: e?.statusCode ?? 500, details: e?.details });
  }
}

async function runStdio() {
  const ctx = createContext(loadConfig(), { startQueue: false });
  let buffer = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    buffer += String(chunk);
    let idx: number;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 1);
      if (!line) continue;
      let req: JsonRpcReq;
      try { req = JSON.parse(line); } catch { write(err(null, -32700, 'Parse error')); continue; }
      const res = await handle(ctx, req);
      if (res) write(res);
    }
  }
  ctx.db.close();
}

async function runHttp(port: number) {
  const ctx = createContext(loadConfig(), { startQueue: false });
  const server = http.createServer(async (req, res) => {
    const remote = req.socket.remoteAddress ?? '';
    const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
    if (!loopback) { res.statusCode = 403; res.end('forbidden'); return; }
    if (req.method === 'GET' && req.url === '/tools') {
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ tools: getToolCatalog() }));
      return;
    }
    if (req.method !== 'POST') { res.statusCode = 405; res.end('method not allowed'); return; }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.from(c));
    let body: JsonRpcReq;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { res.statusCode = 400; res.end('invalid json'); return; }
    const out = await handle(ctx, body);
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(out ?? { ok: true }));
  });
  server.listen(port, '127.0.0.1', () => { console.error('[lumenrealm-mcp] loopback http on http://127.0.0.1:' + port); });
}

const arg = process.argv.slice(2);
const httpIdx = arg.indexOf('--http');
if (httpIdx >= 0) {
  const port = Number(arg[httpIdx + 1] ?? 4310);
  void runHttp(Number.isFinite(port) ? port : 4310).catch((e) => { console.error(e); process.exit(1); });
} else {
  void runStdio().catch((e) => { console.error(e); process.exit(1); });
}
