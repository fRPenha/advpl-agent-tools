#!/usr/bin/env node
// Depura um fonte: breakpoints nas linhas, roda o programa e lê variáveis a cada parada.
// Uso: debug.mjs [--profile <nome>] <fonte> <linha[,linha...]> <programa> [VAR...]
// Saída: JSON {breakpoints, paradas:[{line, vars}], fim}. ADVPL_MAX_STOPS limita as paradas (padrão 20).
import { debugSession } from '../src/client.mjs';
import { locals } from '../src/dap.mjs';
import { profileArgs } from '../src/profiles.mjs';

if (process.argv.length === 3 && process.argv[2] === '--help') {
  console.log('uso: advpl-debug [--profile <nome>] <fonte> <linha[,linha...]> <programa> [VAR...]');
  process.exit(0);
}

let fonte, linhas, programa, vars, dap;
try {
  const { profile, positionals } = profileArgs(process.argv.slice(2));
  [fonte, linhas, programa, ...vars] = positionals;
  if (!programa) throw new Error('uso: debug.mjs [--profile <nome>] <fonte> <linha[,linha...]> <programa> [VAR...]');
  dap = debugSession({ profile });
} catch (error) {
  console.error(error.message);
  process.exit(2);
}
const max = Number(process.env.ADVPL_MAX_STOPS ?? 20);
const r = { paradas: [] };
try {
  r.breakpoints = await dap.start(programa, [{ path: fonte, lines: linhas.split(',').map(Number) }]);
  for (;;) {
    const { event, body } = await dap.nextOf(['stopped', 'terminated', 'exit'], 120000);
    if (event !== 'stopped') { r.fim = event; break; }
    r.paradas.push(await locals(dap, body.threadId, vars));
    if (r.paradas.length >= max) { r.fim = `limite de ${max} paradas`; break; }
    await dap.request('continue', { threadId: body.threadId });
  }
} catch (e) { r.erro = e.message; }
finally { await dap.close(); }
if (dap.erroNavegador) r.erro = dap.erroNavegador; // a causa real; o erro do loop é só consequência
console.log(JSON.stringify(r));
process.exit(r.erro ? 1 : 0); // o navegador e o broker deixam handles abertos
