# advpl-agent-tools

Verifica a sintaxe, compila e depura fontes ADVPL/TLPP a partir de um agente de IA (Claude Code, Codex e similares), sem VS Code.

- **Code mode:** o agente chama as CLIs ou importa um módulo Node. Não há servidor MCP nem definição de ferramenta ocupando contexto.
- **Conexão direta:** compile e debug falam com o seu AppServer pelos binários da TOTVS (`@totvs/tds-ls` e `@totvs/tds-da`).
- **Credenciais:** o modo local lê a senha do ambiente. O modo broker mantém a senha fora do agente. O token de debug nasce e morre dentro do bridge.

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

Requer Git e Node 20.11+ com npm. Os exemplos sintéticos abaixo dispensam credenciais, includes externos, navegador e AppServer.

### Linux (Bash)

```bash
git clone https://github.com/fRPenha/advpl-agent-tools
cd advpl-agent-tools
npm ci
npm test
ADVPL_CONFIG=examples/check.config.json node bin/check.mjs examples/check-ok.prw examples/check-erro.prw
```

### Windows (PowerShell)

```powershell
git clone https://github.com/fRPenha/advpl-agent-tools
Set-Location advpl-agent-tools
npm.cmd ci
npm.cmd test
$env:ADVPL_CONFIG = 'examples/check.config.json'
node bin/check.mjs examples/check-ok.prw examples/check-erro.prw
Remove-Item Env:ADVPL_CONFIG
```

O primeiro arquivo deve retornar `ok` e o segundo, `error`. O `npm test` inclui uma falha de conexão esperada com o loopback. Para listar os argumentos, rode `node bin/check.mjs --help`, `node bin/compile.mjs --help` ou `node bin/debug.mjs --help`.

O npm baixa os binários TDS e o Playwright. Para compilar ou depurar, configure seu AppServer conforme as seções abaixo. Mantenha configs e fontes privados fora de commits e exemplos compartilhados.

Para depurar, o Playwright precisa de um Chromium:

```bash
npx playwright-core install chromium-headless-shell
```

Copie `config.example.json` para `advpl.config.json` e ajuste servidor, porta, build, ambiente, includes e `smartclientUrl`. Campos opcionais: `advpls` e `debugAdapter` (caminhos de outros binários).

## Uso

### Verificação local de sintaxe

```bash
node bin/check.mjs src/meufonte.prw src/outro.tlpp
```

O `advpl-check` recebe caminhos explícitos dos fontes alterados e usa o motor oficial TDS local. O comando funciona sem VS Code, credenciais ou conexão com AppServer. Use-o antes da compilação quando quiser uma revisão rápida de sintaxe.

O check lê `ADVPL_CONFIG` (padrão `./advpl.config.json`) e usa os campos `includes` e `advpls`. Caminhos relativos em `includes` partem do diretório de execução. O check lê fontes em CP1252 por padrão. Para fontes UTF-8, defina `"encoding": "utf-8"` na configuração.

A saída é um JSON com `files`. Cada item tem `file`, `status` e `diagnostics` com linha a partir de 1, severidade LSP e mensagem. `ok` indica que o motor respondeu sem erros. `error` indica erro de análise. `inconclusive` traz um `reason` para casos como include ausente, arquivo ilegível ou diagnóstico que não chegou a tempo.

O código de saída é 0 quando o comando devolve um relatório, inclusive com erros de análise. Consulte o `status` de cada arquivo. Sem caminhos, o comando mostra o uso e sai com código 2. A compilação e o teste no ambiente continuam necessários.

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

### Perfis nomeados no modo local

Crie um arquivo de configuração por ambiente no formato de `config.example.json`. Preencha o servidor, o ambiente e, se quiser, o campo `user`. Mantenha a senha em `PROTHEUS_PSW` no ambiente da sessão. Se `PROTHEUS_USER` estiver definido, ele tem precedência sobre `user`.

Crie `advpl.profiles.json` com os nomes e caminhos dos arquivos:

```json
{
  "dev": "config/dev.json",
  "qa": "config/qa.json"
}
```

Os caminhos do mapa partem da pasta de `advpl.profiles.json`. Os caminhos dentro de cada configuração seguem as regras do modo local. Se o mapa estiver em outro local, aponte `ADVPL_PROFILES` para ele.

```bash
node bin/compile.mjs --profile dev src/meufonte.prw
node bin/debug.mjs --profile qa src/meufonte.prw 8,12 u_meufonte NI NSOMA
```

Na API Node, passe `{ profile: 'dev' }` como segundo argumento de `compile` ou primeiro de `debugSession`. Sem perfil, o modo local continua usando `ADVPL_CONFIG`. Com `ADVPL_BRIDGE`, o destino vem do comando fixo do broker e `--profile` é rejeitado. O `advpl-check` continua usando `ADVPL_CONFIG`.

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
| `ADVPL_PROFILES` | Mapa dos perfis locais (padrão `./advpl.profiles.json`) |
| `ADVPL_BRIDGE` | Comando do broker, array JSON |
| `CHROMIUM` | Executável do Chromium, se o `playwright-core` não achar o seu |
| `ADVPL_INSECURE_TLS=1` | Aceita certificado de CA interna no SmartClient HTML |
| `ADVPL_MAX_STOPS` | Máximo de paradas no `debug.mjs` (padrão 20) |

### Pelo código (code mode)

```js
import { check, compile, debugSession } from './src/client.mjs';
import { locals } from './src/dap.mjs';

console.log(await check(['src/a.prw']));
const r = await compile(['src/a.prw']);
const dap = debugSession();
await dap.start('u_a', [{ path: 'src/a.prw', lines: [8] }]);
const { body } = await dap.nextOf(['stopped', 'terminated'], 120000);
console.log(await locals(dap, body.threadId, ['NI']));
await dap.close();
```

## Testar no Windows

Um usuário relatou que instalou a versão pública no Windows e a usa para compilar, depurar e testar. O roteiro abaixo usa um AppServer de desenvolvimento e serve também para verificar as CLIs desta revisão.

1. **Instale** (PowerShell, Node 20.11+):

   ```powershell
   git clone https://github.com/fRPenha/advpl-agent-tools; cd advpl-agent-tools
   npm.cmd ci
   npm.cmd test
   npx.cmd playwright-core install chromium-headless-shell
   ```

   O `npm test` também roda os testes do check e dos perfis. A linha `Could not connect to server` antes disso é esperada.

2. **Instale a skill** para o agente saber quando usar as CLIs:

   ```powershell
   Copy-Item -Recurse skills\advpl "$env:USERPROFILE\.claude\skills\advpl"
   ```

3. **Crie o `advpl.config.json`** a partir do `config.example.json`. No JSON, caminho do Windows usa barra dupla ou barra normal: `"includes": ["C:\\totvs\\includes"]` ou `["C:/totvs/includes"]`. O `build` é a versão do AppServer (ex.: `7.00.240223P`), a mesma que aparece na conexão do VS Code (TDS). Se o SmartClient HTML usar certificado de CA interna, defina `$env:ADVPL_INSECURE_TLS='1'`.

4. **Compile o exemplo:**

   ```powershell
   $env:PROTHEUS_USER='seu.usuario'; $env:PROTHEUS_PSW='...'
   node bin/compile.mjs examples/cdbgtst.prw
   ```

   Esperado: `"ok":true` e código de saída 0.

5. **Depure o exemplo**, com breakpoint na linha 8 (`nSoma += nI * 10`):

   ```powershell
   $env:ADVPL_MAX_STOPS='5'
   node bin/debug.mjs examples/cdbgtst.prw 8 u_cdbgtst NI NSOMA
   ```

   Esperado: cinco paradas na linha 8, com `NI` de 1 a 5 e `NSOMA` em 0, 10, 30, 60 e 100.

6. **Devolva** o JSON de cada passo e, se der erro, a mensagem completa do terminal. Não envie a URL do SmartClient, o token nem prints que mostrem esses dados.

## Segurança

- O servidor, o ambiente e os binários vêm só da config no argumento. O que chega pelo stdin não troca o host, então o agente não consegue mandar a senha para outro lugar.
- O script INI da compilação vai por pipe (`/dev/stdin`): a senha não toca o disco. No Windows, que não tem `/dev/stdin`, o INI vai para um arquivo no temporário do usuário e é apagado ao fim da compilação.
- No debug, o bridge reescreve o `launch` com token, ambiente e URL da config e apaga token e senha de toda mensagem que volta.
- A URL do SmartClient HTML não é impressa.
- Use um usuário e um ambiente de desenvolvimento. Não aponte para produção.

## Limites

- No Linux x86-64, validamos a instalação limpa, a suíte local e a demonstração do check. A suíte usa loopback e fixtures, sem AppServer. TLPP tem cobertura em fixture local.
- Em comparação com o compilador de um AppServer de teste, o check concordou em três fontes ADVPL sintéticos e três reais. A comparação com TLPP segue pendente.
- Compilação e debug foram exercitados com AppServer em uma revisão anterior. A instalação do Chromium e o debug ponta a ponta seguem pendentes nesta revisão.
- Há relato de compilação, depuração e testes reais com a versão pública no Windows. A regressão automatizada desta revisão foi executada no Linux. A execução no Windows e no macOS segue pendente. O modo broker instalado em `/opt` é exclusivo do Linux.
- O motor local pode devolver só o primeiro diagnóstico. Sem o `std.ch` real, o substituto mínimo pode gerar falsos erros em construções que dependem dele. Confirme os diagnósticos na compilação.
- Um comando de broker cobre compilar e depurar. Não dá para liberar só um dos dois.
- O debug usa o SmartClient HTML (`smartclientUrl`). SmartClient desktop não é suportado.

## Licença

MIT ou Apache-2.0, à sua escolha (`LICENSE-MIT`, `LICENSE-APACHE`). Os pacotes `@totvs/tds-ls`, `@totvs/tds-da` e `playwright-core` são Apache-2.0 e baixados pelo npm; este repositório não redistribui binários.
