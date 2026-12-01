// Cliente DAP mínimo (lado do agente). Fala com o agent.mjs direto ou por um broker de credenciais.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { frame, onFrames } from './lsp.mjs';

export function startDap(cmd, args, opts = {}) {
  const p = spawn(cmd, args, { ...opts, stdio: ['pipe', 'pipe', 'inherit'] });
  const ev = new EventEmitter();
  const pending = new Map();
  let seq = 0, saiu = null;
  onFrames(p.stdout, (m) => {
    if (m.type === 'event') ev.emit(m.event, m.body ?? {});
    else if (m.type === 'response' && pending.has(m.request_seq)) {
      const { ok, ko } = pending.get(m.request_seq); pending.delete(m.request_seq);
      m.success ? ok(m.body ?? {}) : ko(new Error(`${m.command}: ${m.message}`));
    }
  });
  p.on('exit', (code) => { saiu = code; for (const { ko } of pending.values()) ko(new Error(`bridge saiu (${code})`)); ev.emit('exit', code); });
  const request = (command, a = {}) => new Promise((ok, ko) => { if (saiu !== null) return ko(new Error(`bridge saiu (${saiu})`)); const s = ++seq; pending.set(s, { ok, ko }); p.stdin.write(frame({ seq: s, type: 'request', command, arguments: a })); });
  const next = (event, ms) => new Promise((ok, ko) => {
    const t = setTimeout(() => { ev.off(event, h); ko(new Error(`sem "${event}" em ${ms / 1000}s`)); }, ms);
    const h = (b) => { clearTimeout(t); ok(b); };
    ev.once(event, h);
  });
  // Primeiro de vários eventos (ex.: stopped ou terminated); limpa listeners e timer.
  const nextOf = (events, ms) => new Promise((ok, ko) => {
    const hs = events.map((e) => [e, (b) => { done(); ok({ event: e, body: b }); }]);
    const done = () => { clearTimeout(t); for (const [e, h] of hs) ev.off(e, h); };
    const t = setTimeout(() => { done(); ko(new Error(`sem ${events.join('/')} em ${ms / 1000}s`)); }, ms);
    for (const [e, h] of hs) ev.on(e, h);
  });
  return { request, on: ev.on.bind(ev), next, nextOf, close: () => p.stdin.end() };
}

// Linha e variáveis locais do frame do topo, filtradas por nome.
export async function locals(dap, threadId, names) {
  const st = await dap.request('stackTrace', { threadId, startFrame: 0, levels: 20 });
  const stackFrames = st.stackFrames;
  if (!stackFrames?.length) throw new Error(`stackTrace vazio: ${JSON.stringify(st).slice(0, 300)}`);
  const { scopes } = await dap.request('scopes', { frameId: stackFrames[0].id });
  const sc = scopes.find((s) => /local/i.test(s.name)) ?? scopes[0];
  const { variables } = await dap.request('variables', { variablesReference: sc.variablesReference });
  return { line: stackFrames[0].line, vars: Object.fromEntries(variables.filter((v) => !names?.length || names.includes(v.name)).map((v) => [v.name, v.value])) };
}
