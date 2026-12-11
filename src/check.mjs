import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { advplsBin } from "./advpl.mjs";
import { startLsp } from "./lsp.mjs";

function commonDir(a, b) {
  const x = a.split(sep), y = b.split(sep);
  let i = 0;
  while (i < x.length && x[i] === y[i]) i++;
  return x.slice(0, i).join(sep) || sep;
}

// O Protheus ignora maiúsculas em #include; no Linux o advpls não. Cria links com o nome exato citado,
// seguindo os includes encontrados (ponto fixo), num diretório temporário.
function caseLinks(dir, includeDirs, texts) {
  const index = new Map();
  for (const d of includeDirs) for (const name of readdirSync(d)) if (!index.has(name.toLowerCase())) index.set(name.toLowerCase(), join(d, name));
  const seen = new Set(), queue = [...texts];
  mkdirSync(dir, { recursive: true });
  // O std.ch real vem embutido no compilador do AppServer; sem ele o parser acusa C2090 em todo fonte.
  const std = join(dir, "std.ch");
  if (index.has("std.ch")) copyFileSync(index.get("std.ch"), std);
  else writeFileSync(std, "// stub: std.ch embutido no compilador\n#command DO WHILE <exp> => WHILE <exp>\n#command NEXT <v> => NEXT\n");
  for (const text of queue) {
    for (const [, name] of text.matchAll(/^\s*#\s*include\s+["<']([^">']+)[">']/gim)) {
      const target = index.get(name.toLowerCase());
      if (!target || name.toLowerCase() === "std.ch" || seen.has(name) || name.includes("/") || name.includes("\\")) continue;
      seen.add(name);
      try { copyFileSync(target, join(dir, name)); } catch { continue; }
      try { queue.push(readFileSync(target, "latin1")); } catch { /* diretório ou ilegível */ }
    }
  }
}

const inconclusive = (file, reason, diagnostics = []) => ({ file, status: "inconclusive", reason, diagnostics });

function summarize(file, items) {
  const diagnostics = items.map((item) => ({
    line: item.range.start.line + 1,
    // shortcut: advpls marca W0003/W0004 como erro (sev 1) mas o compilador compila. Lista por mensagem, ampliar se surgirem outros avisos.
    severity: /is not Local|never used|not used/i.test(item.message) ? 2 : item.severity ?? 1,
    message: item.message,
  }));
  if (items.some(({ code, message }) => String(code) === "C2090" || /\bC2090\b|file not found/i.test(message))) {
    return inconclusive(file, "missing_include", diagnostics);
  }
  return { file, status: diagnostics.some(({ severity }) => severity === 1) ? "error" : "ok", diagnostics };
}

export async function check(paths, { timeoutMs = 5000 } = {}) {
  const files = [];
  const configPath = resolve(process.env.ADVPL_CONFIG ?? "advpl.config.json");
  let config, includes, decoder;
  try {
    config = JSON.parse(readFileSync(configPath, "utf8"));
    const dirs = config.includes ?? [];
    if (!Array.isArray(dirs)) throw new Error();
    includes = dirs.map((dir) => resolve(process.cwd(), dir));
    if (config.advpls != null && typeof config.advpls !== "string") throw new Error();
  } catch {
    return { files: paths.map((file) => inconclusive(file, "invalid_config")) };
  }
  try {
    decoder = new TextDecoder(config.encoding ?? "windows-1252", { fatal: true });
  } catch {
    return { files: paths.map((file) => inconclusive(file, "invalid_encoding")) };
  }
  if (includes.some((dir) => {
    try { return !statSync(dir).isDirectory(); }
    catch { return true; }
  })) {
    return { files: paths.map((file) => inconclusive(file, "missing_include_directory")) };
  }

  const documents = new Map();
  for (const [index, file] of paths.entries()) {
    if (![".prw", ".tlpp"].includes(extname(file).toLowerCase())) {
      files[index] = inconclusive(file, "unsupported_file");
      continue;
    }
    const uri = pathToFileURL(resolve(file)).href;
    let bytes;
    try { bytes = readFileSync(file); }
    catch { files[index] = inconclusive(file, "unreadable_file"); continue; }
    try {
      if (!documents.has(uri)) documents.set(uri, { uri, languageId: "advpl", version: 1, text: decoder.decode(bytes), indices: [] });
      documents.get(uri).indices.push(index);
    } catch {
      files[index] = inconclusive(file, "invalid_encoding");
    }
  }
  if (!documents.size) return { files };

  // O advpls só analisa fonte dentro do workspace: a raiz é o ancestral comum dos fontes, não a pasta da config.
  const dirsOfSources = [...documents.values()].map(({ uri }) => dirname(fileURLToPath(uri)));
  const root = dirsOfSources.reduce((a, b) => {
    const rel = relative(a, b);
    return rel.startsWith("..") || isAbsolute(rel) ? commonDir(a, b) : a;
  });
  const rootUri = pathToFileURL(root).href;
  const home = mkdtempSync(join(tmpdir(), "advpl-check-"));
  const links = join(home, "includes");
  caseLinks(links, includes, [...documents.values()].map(({ text }) => text));
  // Só o diretório de links vai ao advpls: o das includes com nomes duplicados por caixa o confunde.
  includes.splice(0, includes.length, links);
  const settings = [
    { scope: "server", key: "usageInfo", value: "disabled" },
    { scope: "linter", key: "behavior", value: "enableOnlyOpenFiles" },
    { scope: "linter", key: "includes", value: includes.join(";") },
  ];
  // Evita que a configuração de outra sessão TDS interfira no diagnóstico local.
  const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home,
    TMPDIR: home, TEMP: home, TMP: home };
  delete env.PROTHEUS_USER;
  delete env.PROTHEUS_PSW;
  delete env.ADVPL_BRIDGE;

  let done;
  const diagnosticsReceived = new Promise((resolve) => { done = resolve; });
  const lsp = startLsp(resolve(advplsBin(config)), {
    cwd: root, env,
    onMessage({ method, id, params }) {
      if (id != null) {
        lsp.respond(id, method === "workspace/configuration" ? params.items.map(() => null) : null);
      } else if (method === "textDocument/publishDiagnostics" && Array.isArray(params?.diagnostics)) {
        const document = documents.get(params.uri);
        if (!document || !params.diagnostics.every((item) =>
          Number.isInteger(item?.range?.start?.line) && typeof item.message === "string")) return;
        for (const index of document.indices) files[index] = summarize(paths[index], params.diagnostics);
        documents.delete(params.uri);
        if (!documents.size) done("complete");
      }
    },
  });
  let initialized = false;
  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => resolve(initialized ? "diagnostic_timeout" : "initialization_timeout"), timeoutMs);
  });
  const analyze = async () => {
    await lsp.request("initialize", {
      processId: process.pid, rootUri, rootPath: root, workspaceFolders: [{ uri: rootUri, name: "advpl" }],
      capabilities: { textDocument: { diagnostic: {}, publishDiagnostics: { relatedInformation: true } },
        workspace: { configuration: true, workspaceFolders: true } },
      initializationOptions: { settings },
    });
    initialized = true;
    lsp.notify("initialized", {});
    lsp.notify("workspace/didChangeConfiguration", { settings });
    for (const { indices, ...textDocument } of documents.values()) lsp.notify("textDocument/didOpen", { textDocument });
    return diagnosticsReceived;
  };
  try {
    const reason = await Promise.race([
      analyze().catch(() => "engine_failed"),
      lsp.exited.then((code) => code === 0 ? "no_diagnostics" : "engine_failed"),
      deadline,
    ]);
    for (const { indices } of documents.values()) {
      for (const index of indices) files[index] = inconclusive(paths[index], reason);
    }
  } finally {
    clearTimeout(timer);
    lsp.close();
    await lsp.exited;
    rmSync(home, { recursive: true, force: true });
  }
  return { files };
}
