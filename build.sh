#!/bin/bash
# Compila o Acervo.app. Uso: ./build.sh [pasta-de-saída] [opções extras do swiftc]
set -euo pipefail
cd "$(dirname "$0")"
OUT="${1:-build}"
shift || true
APP="$OUT/Acervo.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O -swift-version 5 "$@" Sources/main.swift Sources/voice.swift -o "$APP/Contents/MacOS/Acervo"
swiftc -O -swift-version 5 Sources/mcp.swift -o "$APP/Contents/MacOS/acervo-mcp"
cp Resources/* "$APP/Contents/Resources/"
swiftc -swift-version 5 icone.swift -o "$OUT/icone"
"$OUT/icone" "$OUT/Acervo.iconset"
iconutil -c icns "$OUT/Acervo.iconset" -o "$APP/Contents/Resources/Acervo.icns"
rm -rf "$OUT/icone" "$OUT/Acervo.iconset"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Acervo</string>
  <key>CFBundleIdentifier</key><string>local.acervo.editor</string>
  <key>CFBundleExecutable</key><string>Acervo</string>
  <key>CFBundleIconFile</key><string>Acervo</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleDevelopmentRegion</key><string>pt-BR</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSMicrophoneUsageDescription</key><string>O Acervo usa o microfone para transcrever o que você fala quando você clica em Ditar.</string>
  <key>CFBundleDocumentTypes</key><array><dict>
    <key>CFBundleTypeName</key><string>Markdown</string>
    <key>CFBundleTypeRole</key><string>Editor</string>
    <key>LSHandlerRank</key><string>Alternate</string>
    <key>CFBundleTypeExtensions</key><array><string>md</string><string>markdown</string><string>txt</string></array>
  </dict><dict>
    <key>CFBundleTypeName</key><string>Planilha CSV</string>
    <key>CFBundleTypeRole</key><string>Editor</string>
    <key>LSHandlerRank</key><string>Alternate</string>
    <key>CFBundleTypeExtensions</key><array><string>csv</string></array>
  </dict></array>
</dict></plist>
PLIST
codesign --force --sign - "$APP"
echo "Pronto: $APP"
