#!/bin/bash
# Builds the watch app for the watchOS simulator from the shipped sources
# (the files plugins/with-watch.js puts into the watch app) with Harness.swift
# as its first screen. macOS with Xcode only.
# Usage: tools/watch-snapshots/build.sh <out folder>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
out="$1"
app="$out/WatchSnapshots.app"
src="$out/src"
rm -rf "$app" "$src"
mkdir -p "$app" "$src"
cp "$root"/plugins/watch/app/*.swift "$root/plugins/watch/shared/WatchShared.swift" "$root/modules/flowplan-native/ios/WatchProtocol.swift" "$here/Harness.swift" "$src/"
# The one change to the shipped sources: which view the window starts with.
perl -0pi -e 's/WindowGroup \{\s*FWRootView\(\)/WindowGroup {\n      ShotRootView()/ or die "FWRootView not found\n"' "$src/FlowplanWatchApp.swift"

xcrun --sdk watchsimulator swiftc \
  -target "$(uname -m)-apple-watchos10.0-simulator" \
  -sdk "$(xcrun --sdk watchsimulator --show-sdk-path)" \
  -swift-version 5 -module-name WatchSnapshots -parse-as-library -Onone \
  -o "$app/WatchSnapshots" "$src"/*.swift

locales="$(node "$here/strings.js" "$app")"
cat > "$app/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>app.flowplan.watch-snapshots</string>
  <key>CFBundleExecutable</key><string>WatchSnapshots</string>
  <key>CFBundleName</key><string>Flowplan</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleLocalizations</key><array>$locales</array>
  <key>CFBundleSupportedPlatforms</key><array><string>WatchSimulator</string></array>
  <key>MinimumOSVersion</key><string>10.0</string>
  <key>UIDeviceFamily</key><array><integer>4</integer></array>
  <key>WKApplication</key><true/>
  <key>WKWatchOnly</key><true/>
</dict>
</plist>
PLIST
codesign --force --sign - "$app"
echo "$app"
