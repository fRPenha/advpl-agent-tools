// Entrada única para um broker de credenciais: um comando fixo compila e depura.
// O stdin decide o modo: JSON ({files:[...]}) compila; frame DAP (Content-Length:) abre sessão de debug.
// A config vem só do argumento fixo do broker: pelo stdin o agente poderia trocar o servidor.
// Uso: node src/agent.mjs <config.json>
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
export const modo = (chunk) => (String(chunk).trimStart().startsWith('{') ? 'compile' : 'debug');

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cfg = process.argv[2];
  if (!cfg || process.argv.length > 3) { console.error('uso: agent.mjs <config.json>'); process.exit(2); }
  const chunk = await new Promise((ok) => process.stdin.once('data', ok));
  const input = new PassThrough(); // unshift depois do fim do stdin deixa o for-await pendurado
  input.write(chunk);
  process.stdin.pipe(input);
  if (modo(chunk) === 'compile') {
    process.argv = [process.argv[0], process.argv[1], '--stdin', cfg];
    process.exitCode = await (await import('./advpl.mjs')).main(input);
  } else {
    process.argv = [process.argv[0], process.argv[1], cfg];
    await (await import('./debug-bridge.mjs')).main(input);
  }
}
