// Cliente LSP mínimo para o `advpls language-server` (stdio).
import { spawn } from 'node:child_process';

// Framing Content-Length (LSP e DAP usam o mesmo).
export const frame = (o) => { const s = JSON.stringify(o); return `Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`; };
export function onFrames(stream, cb) {
  let buf = Buffer.alloc(0);
  stream.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const h = buf.indexOf('\r\n\r\n');
      if (h < 0) return;
      const len = Number(/Content-Length: (\d+)/i.exec(buf.subarray(0, h).toString())?.[1]);
      if (buf.length < h + 4 + len) return;
      const body = buf.subarray(h + 4, h + 4 + len).toString();
      buf = buf.subarray(h + 4 + len);
      cb(JSON.parse(body), body);
    }
  });
}

export function startLsp(bin, { cwd, env, onMessage } = {}) {
  const p = spawn(bin, ['language-server'], { cwd, env, stdio: ['pipe', 'pipe', 'ignore'] });
  let seq = 0;
  const pending = new Map();
  onFrames(p.stdout, (msg) => {
    if (!msg.method && msg.id != null && pending.has(msg.id)) {
      const { ok, ko } = pending.get(msg.id); pending.delete(msg.id);
      msg.error ? ko(new Error(msg.error.message)) : ok(msg.result);
    } else if (msg.method) onMessage?.(msg);
  });
  const send = (o) => p.stdin.write(frame({ jsonrpc: '2.0', ...o }));
  const request = (method, params) => new Promise((ok, ko) => { const id = ++seq; pending.set(id, { ok, ko }); send({ id, method, params }); });
  const exited = new Promise((resolve) => {
    const stop = (error, code) => {
      for (const { ko } of pending.values()) ko(error);
      pending.clear();
      resolve(code);
    };
    p.once('error', (error) => stop(error, null));
    p.once('close', (code) => stop(new Error(`advpls saiu (${code})`), code));
  });
  p.stdin.on('error', (error) => {
    for (const { ko } of pending.values()) ko(error);
    pending.clear();
  });
  return {
    request, notify: (method, params) => send({ method, params }), exited,
    respond: (id, result) => send({ id, result }),
    close: () => { try { send({ id: ++seq, method: 'shutdown' }); send({ method: 'exit' }); } catch {} setTimeout(() => p.kill(), 500).unref(); },
  };
}

// connType 3 = CONNT_DEBUGGER; serverType 1 = Protheus (protocolMessages.js da extensão).
export async function debugToken(lsp, cfg, user, psw) {
  await lsp.request('initialize', { processId: process.pid, rootUri: null, capabilities: {}, initializationOptions: {} });
  lsp.notify('initialized', {});
  const c = await lsp.request('$totvsserver/connect', { connectionInfo: {
    connType: 3, serverName: cfg.serverName ?? cfg.server, identification: cfg.serverName ?? cfg.server, serverType: 1,
    server: cfg.server, port: cfg.port, build: cfg.build, bSecure: cfg.secure ? 1 : 0, environment: cfg.environment, autoReconnect: true,
  } });
  if (!c?.connectionToken) throw new Error('connect sem token');
  if (!c.needAuthentication) return c.connectionToken;
  if (user == null) return null; // sonda sem credencial: só confirma que o connect funciona
  const a = await lsp.request('$totvsserver/authentication', { authenticationInfo: {
    connectionToken: c.connectionToken, environment: cfg.environment, user, password: psw, encoding: 'CP1252',
  } });
  if (!a?.connectionToken) throw new Error('autenticação recusada');
  return a.connectionToken;
}
