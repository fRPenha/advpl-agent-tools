#!/bin/bash
# Instala o backend headless fora do $HOME, para um broker de credenciais que roda o filho isolado (ex.: systemd DynamicUser + ProtectHome).
# Tudo fica do root e só leitura: o agente não troca o executável que recebe a senha.
# Uso: sudo ./install-opt.sh <node> <advpls> <dir-includes> <config.json> [debugAdapter]
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "rode com sudo" >&2; exit 1; }
[ $# = 4 ] || [ $# = 5 ] || { echo "uso: sudo $0 <node> <advpls> <dir-includes> <config.json> [debugAdapter]" >&2; exit 1; }
node=$(readlink -f "$1"); advpls=$(readlink -f "$2"); inc=$(readlink -f "$3"); cfg=$(readlink -f "$4")
here=$(dirname "$(readlink -f "$0")")/../src
dest=/opt/advpl-agent-tools
install -d -o root -g root -m 755 "$dest"
install -o root -g root -m 755 "$node" "$dest/node"
install -o root -g root -m 755 "$advpls" "$dest/advpls"
for f in advpl.mjs lsp.mjs debug-bridge.mjs agent.mjs; do install -o root -g root -m 644 "$here/$f" "$dest/$f"; done
install -o root -g root -m 644 "$cfg" "$dest/$(basename "$cfg")"
rm -rf "$dest/includes"
cp -r --no-preserve=ownership "$inc" "$dest/includes"
chown -R root:root "$dest/includes"; chmod -R a+rX,go-w "$dest/includes"
# O appre inclui PRTOPDEF.CH etc. em maiúsculas; no Linux o nome do arquivo precisa bater.
(cd "$dest/includes" && for f in *; do u=${f^^}; [ -e "$u" ] || ln -s "$f" "$u"; done)
if [ $# = 5 ]; then
  da=$(readlink -f "$5")
  # O debugAdapter do npm é um gzexe (shell + ELF gzip); extrai o ELF uma vez para não descompactar no tmp a cada sessão.
  if skip=$(head -c 512 "$da" | grep -a -m1 -o '^skip=[0-9]*' | cut -d= -f2); [ -n "$skip" ]; then
    tail -n +"$skip" "$da" | gzip -cd > "$dest/debugAdapter.tmp"
  else cp "$da" "$dest/debugAdapter.tmp"; fi
  chown root:root "$dest/debugAdapter.tmp"; chmod 755 "$dest/debugAdapter.tmp"; mv "$dest/debugAdapter.tmp" "$dest/debugAdapter"
fi
echo "ok: $dest"
echo "Comando que o broker deve rodar, com PROTHEUS_PSW no ambiente (compila; com o 5º arg, também depura):"
if [ $# = 5 ]; then echo "  $dest/node $dest/agent.mjs $dest/$(basename "$cfg")"
else echo "  $dest/node $dest/advpl.mjs --stdin $dest/$(basename "$cfg")"; fi
exit 0
