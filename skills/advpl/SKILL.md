---
name: advpl
description: "Compila e depura fontes ADVPL/TLPP (Protheus) sem VS Code, pelas CLIs do advpl-agent-tools. Use em 'compila este fonte', 'erro de compilação no prw', 'põe breakpoint na linha X', 'quanto vale a variável Y no laço', 'depura a user function'."
---

# advpl

Ferramentas em `<repo>` (o clone do advpl-agent-tools). A credencial vem do ambiente ou do broker em `ADVPL_BRIDGE`. Nunca peça a senha no chat.

## Checar antes de compilar

```bash
node <repo>/bin/check.mjs <fonte>...
```

Sem senha e sem AppServer. Lê `ADVPL_CONFIG` (campos `includes`, `advpls`, `encoding`). Saída: `{files:[{file,status,diagnostics}]}` com `ok`, `error` ou `inconclusive` (`reason` diz por quê). `ok` não garante que compila: o check não resolve símbolos do RPO.

## Compilar

```bash
node <repo>/bin/compile.mjs <fonte...>
```

Com várias configs locais, use `--profile <nome>` (mapa em `ADVPL_PROFILES`); `ADVPL_BRIDGE` recusa `--profile`. Saída: `{ok, exit, lines}`. Com `ok:false`, leia `lines` (código do erro e linha), corrija o fonte e compile de novo. Nome de fonte só com `[a-z0-9_.-]`.

## Depurar

```bash
node <repo>/bin/debug.mjs <fonte> <linha[,linha]> <programa> [VAR...]
```

- `programa` é o que o SmartClient roda, por exemplo `u_minhafunc`.
- Variáveis em maiúsculas (`NI`, não `nI`). Sem `VAR`, volta todas as locais.
- Compile antes: o breakpoint só vale no fonte compilado.
- `ADVPL_MAX_STOPS` limita as paradas (padrão 20). Laço longo: use um valor baixo.
- `fim` diz por que parou: `terminated`, `exit` ou o limite.

Para lógica que as CLIs não cobrem (condição entre paradas, várias leituras), escreva um script com `src/client.mjs` (`compile`, `debugSession().start/nextOf/close`) e `src/dap.mjs` (`locals`). Traga só o resumo para o contexto.

## Regras

- Não imprima nem registre a URL do SmartClient (evento `advpl/openUrl`): ela pode levar a chave de debug.
- Não aponte a config para ambiente de produção.
- Erro `autenticação:` ou `Could not connect`: confira rede, VPN e config antes de mexer no código.
