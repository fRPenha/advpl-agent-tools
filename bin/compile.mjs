#!/usr/bin/env node
// Compila fontes ADVPL/TLPP. Saída: JSON {ok, exit, lines}. rc 0 = compilou.
// Uso: compile.mjs [--profile <nome>] <fonte...>
import { compile } from '../src/client.mjs';
import { profileArgs } from '../src/profiles.mjs';

if (process.argv.length === 3 && process.argv[2] === '--help') {
  console.log('uso: advpl-compile [--profile <nome>] <fonte...>');
  process.exit(0);
}

try {
  const { profile, positionals: fontes } = profileArgs(process.argv.slice(2));
  if (!fontes.length) throw new Error('uso: compile.mjs [--profile <nome>] <fonte...>');
  const r = await compile(fontes, { profile });
  console.log(JSON.stringify(r));
  process.exitCode = r.ok ? 0 : 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
