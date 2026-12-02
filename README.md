# advpl-agent-tools

Compila e depura fontes ADVPL/TLPP a partir de um agente de IA (Claude Code, Codex e similares), sem VS Code.

- **Code mode:** o agente chama duas CLIs ou importa um módulo Node. Não há servidor MCP nem definição de ferramenta ocupando contexto.
- **Nada sai da máquina:** fala direto com o seu AppServer pelos binários da TOTVS (`@totvs/tds-ls` e `@totvs/tds-da`).
- **A senha não passa pelo agente:** vem do ambiente ou de um broker de credenciais. O token de debug nasce e morre dentro do bridge.

## Como funciona

```
agente ── bin/compile.mjs ─┐                      ┌─ advpls cli ──────────────► AppServer
       └─ bin/debug.mjs ───┴─ src/client.mjs ──► src/agent.mjs ─┤
                              (stdin: JSON ou DAP)              └─ advpls language-server (token)
                                                                   + debugAdapter (DAP) ─► AppServer
                                                                   + SmartClient HTML (Chromium headless)
```

`src/agent.mjs` lê o primeiro byte do stdin. `{` compila; `Content-Length:` abre uma sessão de debug (DAP). Assim um único comando, com a config fixa no argumento, atende os dois usos.

## Instalação

Requer Node 20.11+ em Linux, macOS ou Windows.

```bash
git clone https://github.com/fRPenha/advpl-agent-tools && cd advpl-agent-tools
npm install
npm test
```

O `npm install` baixa o `advpls`, o `debugAdapter` e o `playwright-core`. Para depurar, o Playwright precisa de um Chromium:

```bash
npx playwright-core install chromium-headless-shell
```

Copie `config.example.json` para `advpl.config.json` e ajuste servidor, porta, build, ambiente, includes e `smartclientUrl`. Campos opcionais: `advpls` e `debugAdapter` (caminhos de outros binários).

## Uso

### Modo local (credencial no ambiente)

```bash
export PROTHEUS_USER=seu.usuario PROTHEUS_PSW=...
node bin/compile.mjs src/meufonte.prw
node bin/debug.mjs src/meufonte.prw 8,12 u_meufonte NI NSOMA
```

- `compile.mjs` devolve `{ok, exit, lines}` com erros e avisos. rc 0 = compilou.
- `debug.mjs` põe breakpoints nas linhas, roda o programa, lê as variáveis pedidas (em maiúsculas) a cada parada e devolve `{breakpoints, paradas:[{line, vars}], fim}`.

No Windows (PowerShell): `$env:PROTHEUS_USER='seu.usuario'; $env:PROTHEUS_PSW='...'` e os mesmos comandos `node`.

Neste modo o agente consegue ler `PROTHEUS_PSW` do próprio ambiente. Para que ele nunca veja a senha, use um broker.

### Modo broker (a senha fica fora do agente)

Um broker de credenciais roda um comando fixo com `PROTHEUS_PSW` no ambiente do filho e devolve só o stdout. O agente informa o broker em `ADVPL_BRIDGE` (array JSON com o comando):

```bash
export ADVPL_BRIDGE='["meu-broker","advpl-dev"]'
node bin/compile.mjs src/meufonte.prw
```

Comando que o broker deve rodar:

```
<node> <dir>/agent.mjs <dir>/advpl.config.json
```

Se o broker isola o filho (por exemplo `systemd` com `DynamicUser` e `ProtectHome`), ele não enxerga o `$HOME`. `scripts/install-opt.sh` copia node, `advpls`, `debugAdapter`, includes e config para `/opt/advpl-agent-tools`, como root e só leitura, e imprime o comando acima.

### Variáveis de ambiente

| Variável | Uso |
|---|---|
| `ADVPL_CONFIG` | Config do modo local (padrão `./advpl.config.json`) |
| `ADVPL_BRIDGE` | Comando do broker, array JSON |
| `CHROMIUM` | Executável do Chromium, se o `playwright-core` não achar o seu |
| `ADVPL_INSECURE_TLS=1` | Aceita certificado de CA interna no SmartClient HTML |
| `ADVPL_MAX_STOPS` | Máximo de paradas no `debug.mjs` (padrão 20) |

### Pelo código (code mode)

```js
import { compile, debugSession } from './src/client.mjs';
import { locals } from './src/dap.mjs';

const r = await compile(['src/a.prw']);
const dap = debugSession();
await dap.start('u_a', [{ path: 'src/a.prw', lines: [8] }]);
const { body } = await dap.nextOf(['stopped', 'terminated'], 120000);
console.log(await locals(dap, body.threadId, ['NI']));
await dap.close();
```

## Segurança

- O servidor, o ambiente e os binários vêm só da config no argumento. O que chega pelo stdin não troca o host, então o agente não consegue mandar a senha para outro lugar.
- O script INI da compilação vai por pipe (`/dev/stdin`): a senha não toca o disco. No Windows, que não tem `/dev/stdin`, o INI vai para um arquivo no temporário do usuário e é apagado ao fim da compilação.
- No debug, o bridge reescreve o `launch` com token, ambiente e URL da config e apaga token e senha de toda mensagem que volta.
- A URL do SmartClient HTML não é impressa.
- Use um usuário e um ambiente de desenvolvimento. Não aponte para produção.

## Limites

- Windows: só o modo local. O `scripts/install-opt.sh` (modo broker em `/opt`) é só Linux. Compilação e debug no Windows ainda não foram validados contra um AppServer real.
- Um comando de broker cobre compilar e depurar. Não dá para liberar só um dos dois.
- O debug usa o SmartClient HTML (`smartclientUrl`). SmartClient desktop não é suportado.

## Licença

MIT ou Apache-2.0, à sua escolha (`LICENSE-MIT`, `LICENSE-APACHE`). Os pacotes `@totvs/tds-ls`, `@totvs/tds-da` e `playwright-core` são Apache-2.0 e baixados pelo npm; este repositório não redistribui binários.
