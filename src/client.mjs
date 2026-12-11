// Lado do agente: compila e depura pelo src/agent.mjs, direto ou por um broker de credenciais.
// ADVPL_BRIDGE='["cmd","arg",...]': o broker injeta PROTHEUS_PSW e roda agent.mjs com a config fixa.
// Sem ADVPL_BRIDGE: node src/agent.mjs $ADVPL_CONFIG (padrão ./advpl.config.json), PROTHEUS_USER/PROTHEUS_PSW no ambiente.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { startDap } from './dap.mjs';
import { profileConfig } from './profiles.mjs';
export { check } from './check.mjs';

export function bridge(env = process.env, profile) {
  if (profile !== undefined) {
    if (env.ADVPL_BRIDGE) throw new Error('--profile exige modo local. ADVPL_BRIDGE já define o destino no broker.');
    return [process.execPath, [join(import.meta.dirname, 'agent.mjs'), profileConfig(profile, env.ADVPL_PROFILES)]];
  }
  if (env.ADVPL_BRIDGE) { const [cmd, ...args] = JSON.parse(env.ADVPL_BRIDGE); return [cmd, args]; }
  return [process.execPath, [join(import.meta.dirname, 'agent.mjs'), env.ADVPL_CONFIG ?? 'advpl.config.json']];
}

// Devolve o resumo do runner: {ok, exit, lines}.
export async function compile(paths, { profile } = {}) {
  const [cmd, args] = bridge(process.env, profile);
  const p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'inherit'] });
  const closed = new Promise((r) => p.on('close', r));
  p.stdin.end(JSON.stringify({ files: paths.map((f) => ({ name: basename(f), content: readFileSync(f).toString('base64') })) }));
  let out = '';
  for await (const d of p.stdout) out += d;
  const code = await closed;
  // Um broker pode devolver vazio com rc 0 quando o filho falha: sem JSON é falha.
  try { return JSON.parse(out.trim().split('\n').pop()); }
  catch { return { ok: false, exit: code, lines: ['sem resposta do runner (veja o stderr)'] }; }
}

// Sessão DAP que abre o SmartClient HTML sozinha (playwright-core, headless).
// A URL pode carregar a chave de debug: nunca vai para a saída.
export function debugSession({ profile } = {}) {
  const [cmd, args] = bridge(process.env, profile);
  const dap = startDap(cmd, args);
  let browser, erroNavegador;
  dap.on('advpl/openUrl', async ({ url }) => {
    try {
      const { chromium } = await import(process.env.PLAYWRIGHT_CORE ?? 'playwright-core');
      browser = await chromium.launch({ executablePath: process.env.CHROMIUM }); // CHROMIUM se o playwright-core não achar o navegador
      // ADVPL_INSECURE_TLS=1 só para servidor com CA interna fora do NSS do Chromium.
      const page = await (await browser.newContext({ ignoreHTTPSErrors: process.env.ADVPL_INSECURE_TLS === '1' })).newPage();
      await page.goto(url);
    } catch (e) {
      // Sem navegador o programa nunca roda: fecha a sessão para quem espera o "stopped" não ficar parado até o timeout.
      erroNavegador = `SmartClient não abriu: ${e.message.replaceAll(url, '<url>').split('\n')[0]}`;
      console.error(erroNavegador);
      dap.close();
    }
  });
  return {
    ...dap,
    get erroNavegador() { return erroNavegador; },
    // initialize → launch → breakpoints → configurationDone. sources: [{path, lines:[n...]}]
    async start(program, sources) {
      await dap.request('initialize', { clientID: 'advpl-agent', adapterID: 'totvs_language_web_debug', linesStartAt1: true, columnsStartAt1: true, pathFormat: 'path' });
      const ini = dap.next('initialized', 60000);
      const launch = dap.request('launch', { program, isMultiSession: true, enableTableSync: false });
      launch.catch(() => {}); // o erro sai no await abaixo
      await ini;
      const bps = [];
      for (const { path, lines } of sources) {
        const r = await dap.request('setBreakpoints', { source: { name: basename(path), path, content: readFileSync(path).toString('base64') }, breakpoints: lines.map((line) => ({ line })) });
        bps.push(...(r.breakpoints ?? []).map((b) => ({ verified: b.verified, line: b.line, message: b.message })));
      }
      await dap.request('configurationDone');
      await launch;
      return bps;
    },
    async close() {
      await Promise.race([dap.request('disconnect', { terminateDebuggee: true }).catch(() => {}), new Promise((r) => setTimeout(r, 10000))]);
      dap.close();
      await browser?.close();
    },
  };
}
