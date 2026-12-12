// Autoteste sem servidor: valida o INI gerado e o fluxo contra loopback porta 1 (falha de conexão esperada).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildScript, advplsBin } from './advpl.mjs';
import { startDap } from './dap.mjs';
import { bridge } from './client.mjs';
import { launchArgs, redact, stageSource } from './debug-bridge.mjs';
import { modo } from './agent.mjs';
assert.equal(modo('{"files":[]}'), 'compile');
assert.equal(modo('Content-Length: 10\r\n\r\n{}'), 'debug');

const cfg = { server: '127.0.0.1', port: 1, secure: false, build: '7.00.240223P', environment: 'env', includes: [mkdtempSync(join(tmpdir(), 'inc-'))],
  advpls: process.env.ADVPLS ?? advplsBin({}) }; // ADVPLS aponta outro binário (ex.: o da extensão do VS Code)
const cfgFile = join(mkdtempSync(join(tmpdir(), 'advpl-test-')), 'cfg.json');
writeFileSync(cfgFile, JSON.stringify(cfg));
const s = buildScript(cfg, 'u', 'p', ['/a.prw', '/b.prw']);
assert.match(s, /^psw=p$/m);
assert.match(s, /^program=\/a\.prw,\/b\.prw$/m);
// Quebra de linha ou macro na senha seria injeção no INI: o runner recusa.
for (const bad of ['x\n[evil]', 'a${B}']) {
  const r = spawnSync(process.execPath, [join(import.meta.dirname, 'advpl.mjs'), '--stdin', cfgFile], {
    input: JSON.stringify({ files: [{ name: 'a.prw', content: '' }] }), env: { ...process.env, PROTHEUS_USER: 'u', PROTHEUS_PSW: bad } });
  assert.equal(r.status, 2, `senha ${JSON.stringify(bad)} devia ser recusada`);
}
// Fluxo completo pelo --stdin: conecta em 127.0.0.1:1, falha e devolve JSON com ok:false.
const r = spawnSync(process.execPath, [join(import.meta.dirname, 'advpl.mjs'), '--stdin', cfgFile], {
  input: JSON.stringify({ config: { ...cfg, server: '192.0.2.123' }, files: [{ name: 'T.PRW', content: Buffer.from('User Function T()\nReturn\n').toString('base64') }] }),
  env: { ...process.env, PROTHEUS_USER: 'u', PROTHEUS_PSW: 'p' } });
const res = JSON.parse(r.stdout.toString());
assert.equal(res.ok, false);
assert.ok(res.lines.some((l) => /Could not connect/.test(l)), JSON.stringify(res));
// O "config" mandado pelo stdin (server 192.0.2.123) é ignorado: vale só o arquivo do arg.
assert.ok(!r.stderr.toString().includes('192.0.2.123') && !r.stdout.toString().includes('192.0.2.123'));
assert.ok(!r.stdout.toString().includes('psw'), 'senha vazou na saída');
// Debug: o launch do agente não troca servidor, ambiente, token nem navegador; token e senha somem da saída.
const la = launchArgs({ program: 'u_x', token: 'do-agente', environment: 'prod', smartclientUrl: 'http://evil/', webNavigator: '/bin/sh', server: 'evil' },
  { environment: 'env', smartclientUrl: 'https://dev/webapp/' }, 'TOK', '/d');
assert.deepEqual([la.program, la.token, la.environment, la.smartclientUrl, la.webNavigator, la.server], ['u_x', 'TOK', 'env', 'https://dev/webapp/', process.platform === 'win32' ? process.execPath : '/d/nav.sh', undefined]);
assert.equal(redact('{"a":"xTOKy p s"}', ['TOK', 'p s', undefined]), '{"a":"x***y ***"}');
console.log('ok', JSON.stringify(res));
{ // fonte do agente cai no tmp só pelo nome, sem path traversal
  const { mkdtempSync, readFileSync: rf } = await import('node:fs');
  const d = mkdtempSync(join(tmpdir(), 'stage-'));
  const s = stageSource({ name: '../../etc/x.prw', content: Buffer.from('ok').toString('base64') }, d);
  assert.equal(s.path, join(d, 'x.prw')); assert.equal(rf(s.path, 'utf8'), 'ok'); assert.equal(s.content, undefined);
}
{ // transporte: broker pelo ADVPL_BRIDGE, senão agent.mjs local com a config
  assert.deepEqual(bridge({ ADVPL_BRIDGE: '["broker","cap"]' }), ['broker', ['cap']]);
  assert.match(bridge({}).at(1).join(' '), /agent\.mjs advpl\.config\.json$/);
}
{ // nextOf devolve o primeiro evento da lista e não deixa timer pendurado
  const ev = JSON.stringify({ type: 'event', event: 'terminated', body: {} });
  const d = startDap(process.execPath, ['-e', `process.stdout.write('Content-Length: ${ev.length}\\r\\n\\r\\n' + ${JSON.stringify(ev)})`]);
  assert.equal((await d.nextOf(['stopped', 'terminated'], 5000)).event, 'terminated');
}
console.log('ok: transporte e nextOf');
