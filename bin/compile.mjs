#!/usr/bin/env node
// Compila fontes ADVPL/TLPP. Saída: JSON {ok, exit, lines}. rc 0 = compilou.
// Uso: compile.mjs <fonte...>   (transporte: veja src/client.mjs)
import { compile } from '../src/client.mjs';

const fontes = process.argv.slice(2);
if (!fontes.length) { console.error('uso: compile.mjs <fonte...>'); process.exit(2); }
const r = await compile(fontes);
console.log(JSON.stringify(r));
process.exitCode = r.ok ? 0 : 1;
