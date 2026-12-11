// Backend headless (sem VS Code): compila ADVPL/TLPP com o `advpls cli` da TOTVS.
// Credencial só pelo ambiente: PROTHEUS_USER (ou config.user) e PROTHEUS_PSW.
// O script INI vai por pipe (/dev/stdin): a senha não toca o disco (no Windows, arquivo temporário). Só o resumo volta ao console.
//
// Uso:
//   node src/advpl.mjs compile <fonte...>   config em $ADVPL_CONFIG (padrão ./advpl.config.json)
//   node src/advpl.mjs --stdin <config.json> lê {files:[{name, content(base64)}]} do stdin
//     Modo broker: os args vêm fixos do broker, que injeta a senha; o filho pode não ler o $HOME.
//     A config (servidor, binário) vem só do arg: pelo stdin o agente poderia mandar a senha a outro host.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, existsSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, basename } from 'node:path';
import { pathToFileURL } from 'node:url';

const die = (msg) => { console.error(msg); process.exit(2); };

export function advplsBin(cfg) {
  if (cfg.advpls) return cfg.advpls;
  const os = { linux: 'linux', darwin: 'mac', win32: 'windows' }[process.platform];
  const exe = process.platform === 'win32' ? 'advpls.exe' : 'advpls';
  return join(import.meta.dirname, '..', 'node_modules', '@totvs', 'tds-ls', 'bin', os, exe); // npm install @totvs/tds-ls
}

// Valor de INI: sem quebra de linha (injetaria seção) e sem "${" (o advpls expande como macro).
const ini = (k, v) => {
  const s = String(v);
  if (/[\r\n]|\$\{/.test(s)) die(`valor inválido em "${k}"`);
  return `${k}=${s}`;
};

export function buildScript(cfg, user, psw, programs) {
  return [
    'showConsoleOutput=true',
    '[auth]', 'action=authentication',
    ini('server', cfg.server), ini('port', cfg.port), ini('secure', cfg.secure ? 1 : 0),
    ini('build', cfg.build), ini('environment', cfg.environment), ini('user', user), ini('psw', psw),
    '[compile]', 'action=compile',
    ini('program', programs.join(',')), ini('recompile', 'T'), ini('includes', (cfg.includes ?? []).join(',')),
    '',
  ].join('\n');
}

function run(cfg, programs) {
  const user = process.env.PROTHEUS_USER ?? cfg.user;
  const psw = process.env.PROTHEUS_PSW;
  if (!user || !psw) die('defina PROTHEUS_USER (ou "user" na config) e PROTHEUS_PSW no ambiente');
  for (const k of ['server', 'port', 'build', 'environment']) if (cfg[k] == null) die(`config sem "${k}"`);
  const bin = advplsBin(cfg);
  if (!existsSync(bin)) die(`advpls não encontrado em ${bin}`);
  const script = buildScript(cfg, user, psw, programs);
  return new Promise((ok) => {
    let p, tmp;
    if (process.platform === 'win32') {
      // Windows não tem /dev/stdin: o INI vai para um arquivo no tmp do usuário (ACL só dele) e sai no fim.
      tmp = mkdtempSync(join(tmpdir(), 'advpl-ini-'));
      writeFileSync(join(tmp, 'c.ini'), script, { mode: 0o600 });
      p = spawn(bin, ['cli', join(tmp, 'c.ini')], { stdio: ['ignore', 'pipe', 'pipe'] });
    } else {
      // O stdin do filho no Node é socket; o advpls só abre /dev/stdin se for pipe. O cat converte.
      p = spawn('sh', ['-c', 'cat | "$0" cli /dev/stdin', bin], { stdio: ['pipe', 'pipe', 'pipe'] });
      p.stdin.end(script);
    }
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => {
      if (tmp) rmSync(tmp, { recursive: true, force: true });
      // Resumo: erros, avisos e resultado por fonte. Sem trace nem log de conexão.
      const lines = out.split('\n').filter((l) => /\[(ERROR|WARN|SUCCESS|FAIL)|error|warning|compiled|authenticat/i.test(l));
      const failed = code !== 0 || lines.some((l) => /\[(ERROR|FAIL)/.test(l));
      console.log(JSON.stringify({ ok: !failed, exit: code, lines: lines.map((l) => l.trim()).slice(0, 80) }));
      ok(failed ? 1 : 0);
    });
  });
}

async function readStdin(input) {
  let s = '';
  for await (const c of input) s += c;
  return JSON.parse(s);
}

export async function main(input = process.stdin) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === '--stdin' && rest.length === 1) {
    process.umask(0o077); // broker com UMask=0111 (ex.: systemd): o mkdtemp sairia sem bit x e daria EACCES
    const config = JSON.parse(readFileSync(rest[0], 'utf8'));
    const { files } = await readStdin(input);
    if (!Array.isArray(files) || !files.length) die('stdin sem "files"');
    const dir = mkdtempSync(join(tmpdir(), 'advpl-'));
    try {
      // Linux: o appserver exige caminho minúsculo e sem acento.
      const progs = files.map(({ name, content }) => {
        const n = basename(name).toLowerCase();
        if (!/^[a-z0-9_.-]+$/.test(n)) die(`nome de fonte inválido: ${name}`);
        const p = join(dir, n);
        writeFileSync(p, Buffer.from(content, 'base64'));
        return p;
      });
      // O appre abre o include com O_RDWR: em pasta só leitura (/opt) dá EACCES e vira "C2090 File not found".
      const includes = (config.includes ?? []).map((d, i) => {
        const c = join(dir, `inc${i}`);
        cpSync(d, c, { recursive: true, verbatimSymlinks: true }); // sem isso o link aponta de volta para /opt
        return c;
      });
      return await run({ ...config, includes }, progs);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  if (cmd === 'compile' && rest.length) {
    const cfg = JSON.parse(readFileSync(process.env.ADVPL_CONFIG ?? 'advpl.config.json', 'utf8'));
    return run(cfg, rest.map((f) => resolve(f)));
  }
  die('uso: advpl.mjs compile <fonte...> | advpl.mjs --stdin <config.json>');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
