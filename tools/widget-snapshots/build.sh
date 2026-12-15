#!/bin/bash
# Builds the widget screenshot app for the iOS simulator from the shipped
# widget sources (the same files plugins/with-widget-suite.js puts into the
# widget extension) and this folder's harness. macOS with Xcode only.
# Usage: tools/widget-snapshots/build.sh <out folder>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
out="${1:-$root/build/widget-snapshots}"
app="$out/WidgetSnapshots.app"
rm -rf "$app"
mkdir -p "$app"

sources=("$root"/plugins/widget-suite/ios/*.swift "$root/modules/flowplan-native/ios/WidgetShared.swift" "$here"/*.swift)
arch="$(uname -m)"
xcrun --sdk iphonesimulator swiftc \
  -target "$arch-apple-ios17.0-simulator" \
  -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" \
  -swift-version 5 -module-name WidgetSnapshots -Onone \
  -o "$app/WidgetSnapshots" "${sources[@]}"

node "$here/strings.js" "$app" de en
cat > "$app/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>app.flowplan.widget-snapshots</string>
  <key>CFBundleExecutable</key><string>WidgetSnapshots</string>
  <key>CFBundleName</key><string>WidgetSnapshots</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleDevelopmentRegion</key><string>de</string>
  <key>CFBundleLocalizations</key><array><string>de</string><string>en</string></array>
  <key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
  <key>MinimumOSVersion</key><string>17.0</string>
  <key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
  <key>UIApplicationSceneManifest</key>
  <dict><key>UIApplicationSupportsMultipleScenes</key><false/></dict>
  <key>UILaunchScreen</key><dict/>
</dict>
</plist>
PLIST
codesign --force --sign - "$app"
echo "$app"
