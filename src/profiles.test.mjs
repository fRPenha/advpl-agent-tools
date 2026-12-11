import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { bridge } from "./client.mjs";

const dir = mkdtempSync(join(tmpdir(), "advpl-profiles-"));
try {
  const registry = join(dir, "profiles.json");
  writeFileSync(registry, JSON.stringify({ dev: "dev.json", qa: "qa.json" }));
  writeFileSync(join(dir, "dev.json"), "{}");
  writeFileSync(join(dir, "qa.json"), '{"server":"unused.invalid"}');
  writeFileSync(join(dir, "a.prw"), "Function A()\nReturn\n");
  const env = { ADVPL_CONFIG: "legacy.json", ADVPL_PROFILES: registry };
  assert.equal(bridge(env)[1][1], "legacy.json");
  assert.equal(bridge(env, "dev")[1][1], join(dir, "dev.json"));
  assert.equal(bridge(env, "qa")[1][1], join(dir, "qa.json"));
  assert.throws(() => bridge(env, "constructor"), /perfil .* não encontrado/);
  assert.throws(() => bridge({ ...env, ADVPL_BRIDGE: "unused" }, "dev"), /ADVPL_BRIDGE/);

  for (const [command, args] of [["compile", ["a.prw"]], ["debug", ["a.prw", "1", "u_a"]]]) {
    const run = (...options) => {
      const result = spawnSync(process.execPath, [join(import.meta.dirname, "../bin", command + ".mjs"), ...args, ...options], {
        cwd: dir,
        env: { ...process.env, ...env, ADVPL_BRIDGE: "", PROTHEUS_USER: "fixture", PROTHEUS_PSW: "fixture" },
        encoding: "utf8", timeout: 5000,
      });
      assert.ifError(result.error);
      return result;
    };
    for (const options of [["--profile", "unknown"], ["--profile", "dev", "--profile", "qa"]]) {
      const result = run(...options);
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /perfil/);
    }
    // Campos ausentes identificam a configuração recebida pelo runner antes de qualquer conexão.
    for (const [profile, field] of [["dev", "server"], ["qa", "port"]]) {
      const result = run("--profile", profile);
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, new RegExp(`config sem "${field}"`));
    }
  }
  console.log("ok: perfis nomeados de compile e debug");
} finally { rmSync(dir, { recursive: true, force: true }); }
