// Bridge de debug headless: autentica pelo `advpls language-server`, sobe o debugAdapter da TOTVS
// e repassa DAP entre o stdin/stdout e o DA. Credencial só pelo ambiente (PROTHEUS_USER/PROTHEUS_PSW).
// O token nasce e morre aqui: o launch é reescrito com token, ambiente e URL da config,
// e token e senha são apagados de tudo que volta. Atrás de um broker, o agente nunca os vê.
// Uso: node src/debug-bridge.mjs <config.json>   (fala DAP pelo stdin/stdout)
// A URL do SmartClient HTML volta no evento DAP "advpl/openUrl": o lado do agente abre o navegador.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, watch, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { frame, onFrames, startLsp, debugToken } from './lsp.mjs';
import { advplsBin } from './advpl.mjs';

const die = (msg) => { console.error(msg); process.exit(2); };

// O agente escolhe só o que roda; servidor, ambiente, token e navegador vêm da config.
const WIN = process.platform === 'win32';
const KEEP = ['program', 'programArguments', 'isMultiSession', 'enableTableSync', 'noDebug', 'stopOnEntry'];
export function launchArgs(args, cfg, token, dir) {
  const a = Object.fromEntries(KEEP.filter((k) => args?.[k] !== undefined).map((k) => [k, args[k]]));
  return {
    ...a, type: 'totvs_language_web_debug', request: 'launch', name: 'advpl', token, environment: cfg.environment,
    smartclientUrl: cfg.smartclientUrl,
    // Windows não roda .sh: o "navegador" é o próprio node com nav.mjs.
    ...(WIN ? { webNavigator: process.execPath, webNavigatorArgs: [join(dir, 'nav.mjs')] } : { webNavigator: join(dir, 'nav.sh'), webNavigatorArgs: [] }),
    webAgent: '', webAgentArgs: [],
    cwb: dir, workspaceFolders: [dir],
  };
}
export const redact = (s, secrets) => secrets.reduce((t, x) => (x ? t.replaceAll(x, '***') : t), s);

// Atrás de um broker o filho pode não ler o $HOME do agente: o fonte vem em source.content (base64) e vai para o tmp, só pelo nome.
export function stageSource(src, dir) {
  if (src?.content == null) return src;
  const { content, ...rest } = src;
  const path = join(dir, basename(rest.name ?? rest.path ?? 'fonte.prw'));
  writeFileSync(path, Buffer.from(content, 'base64'));
  return { ...rest, path };
}

function daBin(cfg) {
  if (cfg.debugAdapter) return cfg.debugAdapter;
  const os = { linux: 'linux', darwin: 'mac', win32: 'windows' }[process.platform];
  return join(import.meta.dirname, '..', 'node_modules', '@totvs', 'tds-da', 'bin', os, process.platform === 'win32' ? 'debugAdapter.exe' : 'debugAdapter');
}

export async function main(input = process.stdin) {
  const [cfgPath, ...extra] = process.argv.slice(2);
  if (!cfgPath || extra.length) die('uso: debug-bridge.mjs <config.json>');
  process.umask(0o077); // broker com UMask=0111
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  for (const k of ['server', 'port', 'build', 'environment', 'smartclientUrl']) if (cfg[k] == null) die(`config sem "${k}"`);
  const user = process.env.PROTHEUS_USER ?? cfg.user;
  const psw = process.env.PROTHEUS_PSW;
  if (!user || !psw) die('defina PROTHEUS_USER (ou "user" na config) e PROTHEUS_PSW no ambiente');
  const da = daBin(cfg);
  if (!existsSync(da)) die(`debugAdapter não encontrado em ${da}`);

  const dir = mkdtempSync(join(tmpdir(), 'advpl-dbg-'));
  // LSP cifra o token com chaves em $HOME/.totvsls e o DA decifra com as mesmas: os dois usam o tmp da sessão como HOME.
  const home = WIN
    ? { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, USERPROFILE: dir, HOME: dir, TEMP: dir, TMP: dir }
    : { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: dir, TMPDIR: dir };
  const lsp = startLsp(advplsBin(cfg), { cwd: dir, env: home });
  let token;
  try { token = await debugToken(lsp, cfg, user, psw); }
  catch (e) { lsp.close(); rmSync(dir, { recursive: true, force: true }); die(`autenticação: ${e.message}`); }
  const secrets = [token, psw];
  const out = (msg) => process.stdout.write(frame(JSON.parse(redact(JSON.stringify(msg), secrets))));

  // O DA chama o "navegador" com a URL; o script só a grava, e o bridge a devolve como evento.
  if (WIN) {
    // shortcut: ordem dos args do DA no Windows não verificada; grava só os que parecem URL.
    const [tmp, url] = [join(dir, 'url.tmp'), join(dir, 'url')].map((x) => JSON.stringify(x));
    writeFileSync(join(dir, 'nav.mjs'), `import { writeFileSync, renameSync } from 'node:fs';\nwriteFileSync(${tmp}, process.argv.slice(2).filter((a) => /^https?:/i.test(a)).join('\\n') + '\\n');\nrenameSync(${tmp}, ${url});\n`);
  } else {
    writeFileSync(join(dir, 'nav.sh'), `#!/bin/sh\nprintf '%s\\n' "$@" > '${join(dir, 'url.tmp')}' && mv '${join(dir, 'url.tmp')}' '${join(dir, 'url')}'\n`, { mode: 0o700 });
  }
  watch(dir, (_, f) => {
    if (f !== 'url' || !existsSync(join(dir, 'url'))) return;
    const url = readFileSync(join(dir, 'url'), 'utf8').trim().split('\n').pop();
    rmSync(join(dir, 'url'), { force: true });
    out({ seq: 0, type: 'event', event: 'advpl/openUrl', body: { url } });
  });

  const p = spawn(da, [], { cwd: dir, stdio: ['pipe', 'pipe', 'ignore'], env: home });
  const end = (code) => { lsp.close(); p.kill(); rmSync(dir, { recursive: true, force: true }); process.exit(code); };
  onFrames(p.stdout, (msg) => out(msg));
  onFrames(input, (msg) => {
    if (msg.type === 'request' && msg.command === 'attach') {
      return out({ seq: 0, type: 'response', request_seq: msg.seq, command: msg.command, success: false, message: 'attach não suportado; use launch' });
    }
    if (msg.type === 'request' && msg.command === 'launch') msg.arguments = launchArgs(msg.arguments, cfg, token, dir);
    if (msg.type === 'request' && msg.command === 'setBreakpoints') msg.arguments.source = stageSource(msg.arguments.source, dir);
    p.stdin.write(frame(msg));
  });
  input.on('end', () => end(0));
  p.on('exit', (code) => end(code ?? 1));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
