import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const dir = mkdtempSync(join(tmpdir(), "advpl-check-test-"));
const cli = join(import.meta.dirname, "../bin/check.mjs");
try {
  mkdirSync(join(dir, "inc"));
  mkdirSync(join(dir, "second"));
  writeFileSync(join(dir, "inc", "std.ch"), "// synthetic include\n");
  writeFileSync(join(dir, "second", "SECOND.CH"), "// synthetic include\n");
  writeFileSync(join(dir, "config.json"), JSON.stringify({ includes: ["inc", "second"] }));
  const sources = {
    "ok.prw": "#include \"SECOND.CH\"\nFunction POK()\n  Local c := \"ação\"\nReturn c\n",
    "bad.prw": "Function PBAD()\n  Local n := (1 + )\nReturn n\n",
    "include.prw": "#include \"ABSENT_POC.CH\"\nFunction PINCL()\nReturn Nil\n",
  };
  for (const [file, source] of Object.entries(sources)) writeFileSync(join(dir, file), source, "latin1");
  const env = { ...process.env, ADVPL_CONFIG: "config.json", ADVPL_BRIDGE: "unused" };
  delete env.PROTHEUS_USER;
  delete env.PROTHEUS_PSW;
  const run = (...files) => {
    const result = spawnSync(process.execPath, [cli, ...files], { cwd: dir, env, encoding: "utf8", timeout: 15000 });
    assert.ifError(result.error);
    assert.equal(result.stderr, "");
    assert.equal(result.status, 0);
    return JSON.parse(result.stdout).files;
  };
  const results = run(...Object.keys(sources), "missing.prw");
  assert.deepEqual(results.map(({ status }) => status), ["ok", "error", "inconclusive", "inconclusive"], JSON.stringify(results));
  assert.equal(results[1].diagnostics[0].line, 2);
  assert.equal(results[1].diagnostics[0].severity, 1);
  assert.equal(results[2].reason, "missing_include");
  // Config fora da pasta dos fontes: o erro de sintaxe não pode virar ok.
  mkdirSync(join(dir, "cfg"));
  writeFileSync(join(dir, "cfg", "config.json"), JSON.stringify({ includes: ["inc", "second"] }));
  env.ADVPL_CONFIG = "cfg/config.json";
  assert.deepEqual(run("ok.prw", "bad.prw").map(({ status }) => status), ["ok", "error"]);
  env.ADVPL_CONFIG = "config.json";
  writeFileSync(join(dir, "config.json"), JSON.stringify({ includes: ["inc"], advpls: join(dir, "absent-engine") }));
  assert.equal(run("ok.prw")[0].reason, "engine_failed");

  // O servidor confirma initialize, mas nunca publica diagnóstico.
  const lspModule = pathToFileURL(join(import.meta.dirname, "lsp.mjs")).href;
  writeFileSync(join(dir, "language-server"), `
    import { frame, onFrames } from ${JSON.stringify(lspModule)};
    onFrames(process.stdin, ({ method, id }) => {
      if (method === "initialize" || method === "shutdown") {
        process.stdout.write(frame({ jsonrpc: "2.0", id, result: {} }));
      }
      if (method === "exit") process.exit(0);
    });
  `);
  writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  writeFileSync(join(dir, "config.json"), JSON.stringify({ advpls: process.execPath }));
  const checkModule = pathToFileURL(join(import.meta.dirname, "client.mjs")).href;
  const silence = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { check } from ${JSON.stringify(checkModule)};
    console.log(JSON.stringify(await check(["ok.prw"], { timeoutMs: 1000 })));
  `], { cwd: dir, env, encoding: "utf8", timeout: 5000 });
  assert.ifError(silence.error);
  assert.equal(silence.status, 0, silence.stderr);
  assert.equal(JSON.parse(silence.stdout).files[0].reason, "diagnostic_timeout");
  console.log("ok: check local, includes e ausência de diagnóstico");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
