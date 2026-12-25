#!/bin/bash
# Compila e instala o Acervo para o usuário atual.
#   ./install.sh           instala o app
#   ./install.sh --claude  instala o app e conecta as notas ao Claude Code
set -euo pipefail
cd "$(dirname "$0")"

CONNECT=0
for arg in "$@"; do
  case "$arg" in
    --claude) CONNECT=1 ;;
    *) echo "Opção desconhecida: $arg" >&2; exit 1 ;;
  esac
done

if ! xcrun --find swiftc >/dev/null 2>&1; then
  echo "O compilador Swift não foi encontrado. Rode: xcode-select --install" >&2
  exit 1
fi

DEST="${ACERVO_DEST:-$HOME/Applications}"
APP="$DEST/Acervo.app"
if [ -e "$APP" ]; then
  echo "Já existe um Acervo em $DEST. Feche o app, arraste-o para o Lixo e rode de novo." >&2
  exit 1
fi

BUILD="$(mktemp -d)"
trap 'rm -rf "$BUILD"' EXIT
bash ./build.sh "$BUILD"
mkdir -p "$DEST"
ditto "$BUILD/Acervo.app" "$APP"
echo "Instalado em $APP"

BRIDGE_DIR="$HOME/Library/Application Support/Acervo"
BRIDGE="$BRIDGE_DIR/acervo-mcp"
mkdir -p "$BRIDGE_DIR"
cp "$APP/Contents/MacOS/acervo-mcp" "$BRIDGE"

if [ "$CONNECT" = 1 ]; then
  if command -v claude >/dev/null; then
    if claude mcp get acervo >/dev/null 2>&1; then
      echo "O Claude Code já está conectado."
    else
      claude mcp add --scope user acervo -- "$BRIDGE"
    fi
  else
    echo "Claude Code não encontrado. Para conectar outro programa compatível com MCP, use: $BRIDGE"
  fi
fi
