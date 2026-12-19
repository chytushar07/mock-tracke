#!/usr/bin/env node
// Mock Tracker MCP server: read-only access to each person's recorded questions in Google Drive.
// No dependencies (Node 20+). Two ways to run:
//   HTTP (hosted, for claude.ai connectors):  MCP_TOKEN=… MT_PEOPLE=… node mcp/server.mjs      → POST /mcp/<MCP_TOKEN>
//   stdio (Claude desktop app config):        MT_PEOPLE=… node mcp/server.mjs --stdio
// MT_PEOPLE = "Siddhi:<passcode>,Tushar:<passcode>" (the website passcodes; never commit them).
// MT_SCRIPT_URL = the Drive script URL (defaults to the one the website uses, web/drive-config.js).
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createStore } from './data.mjs';
import { makeTools, callTool } from './tools.mjs';
import { UPLOAD_URL } from '../web/drive-config.js';

export const SERVER_INFO = { name: 'mock-tracker', title: 'Mock Tracker', version: '1.0.0' };
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const INSTRUCTIONS = 'Mock Tracker holds every GMAT/CAT practice question a person recorded with the Mock Tracker browser extension (time, answer changes, right/wrong, topic, the question text and pictures). Start with overview, then topics, search_questions and get_question. Each tool takes person (Siddhi or Tushar). Times are m:ss. Never share passcodes; question text is from paid prep sites, so quote it only to the person themselves.';

export function parsePeople(s) {
  const out = {};
  for (const part of String(s || '').split(',')) { const [n, c] = part.split(':').map((x) => x && x.trim()); if (n && c) out[n] = c; }
  return out;
}

/** JSON-RPC handler shared by HTTP and stdio. Returns a response object, or null for notifications. */
export function makeHandler(tools) {
  return async function handle(msg) {
    const { id, method, params } = msg || {};
    const isNote = id === undefined || id === null;
    const ok = (result) => (isNote ? null : { jsonrpc: '2.0', id, result });
    const err = (code, message) => (isNote ? null : { jsonrpc: '2.0', id, error: { code, message } });
    if (!msg || msg.jsonrpc !== '2.0' || typeof method !== 'string') return err(-32600, 'Invalid request');
    switch (method) {
      case 'initialize': {
        const want = params?.protocolVersion;
        return ok({ protocolVersion: VERSIONS.includes(want) ? want : VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
      }
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: tools.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, annotations })) });
      case 'tools/call': return ok(await callTool(tools, params?.name, params?.arguments));
      case 'resources/list': return ok({ resources: [] });
      case 'prompts/list': return ok({ prompts: [] });
      default:
        if (method.startsWith('notifications/')) return null;
        return err(-32601, `Method not found: ${method}`);
    }
  };
}

const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };

export function makeHttpServer({ handle, token, log = () => {} }) {
  if (!token || token.length < 24) throw new Error('MCP_TOKEN must be set (24+ random characters): it is the only thing protecting the data');
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const send = (code, body, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(body == null ? '' : JSON.stringify(body)); };
    if (url.pathname === '/' || url.pathname === '/health') return send(200, { ok: true, app: SERVER_INFO.name, version: SERVER_INFO.version });
    const m = url.pathname.match(/^\/mcp(?:\/([^/]+))?\/?$/);
    const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!m || !(same(m[1] || '', token) || (!m[1] && same(bearer, token)))) return send(404, { error: 'not found' });
    if (req.method === 'GET' || req.method === 'DELETE') return send(405, { error: 'POST only' }, { allow: 'POST' });
    if (req.method !== 'POST') return send(405, { error: 'POST only' }, { allow: 'POST' });
    let raw = ''; for await (const ch of req) { raw += ch; if (raw.length > 1e6) return send(413, { error: 'too large' }); }
    let body; try { body = JSON.parse(raw); } catch { return send(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
    const t0 = Date.now();
    const batch = Array.isArray(body); const outs = (await Promise.all((batch ? body : [body]).map(handle))).filter(Boolean);
    log(`${(batch ? body : [body]).map((b) => b?.method + (b?.params?.name ? ':' + b.params.name : '')).join(',')} ${Date.now() - t0} ms`);
    if (!outs.length) { res.writeHead(202); return res.end(); }
    return send(200, batch ? outs : outs[0]);
  });
}

export function runStdio(handle) {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', async (chunk) => {
    buf += chunk; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
      let msg; try { msg = JSON.parse(line); } catch { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n'); continue; }
      const out = Array.isArray(msg) ? (await Promise.all(msg.map(handle))).filter(Boolean) : await handle(msg);
      if (out && (!Array.isArray(out) || out.length)) process.stdout.write(JSON.stringify(out) + '\n');
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const people = parsePeople(process.env.MT_PEOPLE);
  if (!Object.keys(people).length) { console.error('Set MT_PEOPLE="Siddhi:<passcode>,Tushar:<passcode>"'); process.exit(1); }
  const log = (s) => console.error(`[mock-tracker-mcp] ${new Date().toISOString()} ${s}`);
  const store = createStore({ url: process.env.MT_SCRIPT_URL || UPLOAD_URL, people, log, driveCache: process.env.MT_DRIVE_CACHE !== 'off' });
  const handle = makeHandler(makeTools(store));
  if (process.argv.includes('--stdio')) runStdio(handle);
  else {
    const port = Number(process.env.PORT) || 8787;
    makeHttpServer({ handle, token: process.env.MCP_TOKEN, log }).listen(port, () => log(`listening on :${port}, people: ${Object.keys(people).join(', ')}`));
    for (const p of Object.keys(people)) store.load(p).catch((e) => log(`${p}: first load failed: ${e.message}`)); // warm up
  }
}
