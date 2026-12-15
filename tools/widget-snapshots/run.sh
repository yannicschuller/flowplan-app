#!/bin/bash
# Renders the widget screenshots: boots an iPhone simulator, installs the app
# from build.sh, runs it in German (Berlin time) and copies the PNGs and
# shots.json out of its Documents folder.
# Usage: tools/widget-snapshots/run.sh <app> <out folder>
set -euo pipefail
app="$1"
out="$(mkdir -p "$2" && cd "$2" && pwd)"
id=app.flowplan.widget-snapshots
# The newest iOS runtime and iPhone Pro (the sizes are drawn by the app
# itself; the device only hosts it).
runtime="$(xcrun simctl list runtimes available -j | python3 -c 'import json,sys; r=[x for x in json.load(sys.stdin)["runtimes"] if x["platform"]=="iOS"]; print(sorted(r, key=lambda x: [int(p) for p in x["version"].split(".")])[-1]["identifier"])')"
devtype="$(xcrun simctl list devicetypes -j | python3 -c '
import json, re, sys
t = [x for x in json.load(sys.stdin)["devicetypes"] if re.fullmatch(r"iPhone \d+ Pro", x["name"])]
print(max(t, key=lambda x: int(x["name"].split()[1]))["identifier"])')"
echo "runtime $runtime, device $devtype"
udid="$(xcrun simctl create widget-snapshots "$devtype" "$runtime")"
trap 'xcrun simctl shutdown "$udid" >/dev/null 2>&1 || true; xcrun simctl delete "$udid" >/dev/null 2>&1 || true' EXIT
xcrun simctl boot "$udid"
xcrun simctl bootstatus "$udid" -b
xcrun simctl install "$udid" "$app"
SIMCTL_CHILD_TZ=Europe/Berlin xcrun simctl launch --stdout="$out/app.log" --stderr="$out/app.log" \
  "$udid" "$id" -AppleLanguages "(de)" -AppleLocale de_DE
shots="$(xcrun simctl get_app_container "$udid" "$id" data)/Documents/shots"
# shots.json is written last.
for _ in $(seq 1 300); do
  [ -f "$shots/shots.json" ] && break
  sleep 2
done
tail -n 20 "$out/app.log" 2>/dev/null || true
[ -f "$shots/shots.json" ] || { echo "::error::The widget screenshot app did not finish"; exit 1; }
cp "$shots"/*.png "$shots/shots.json" "$out/"
rm -f "$out/app.log"
echo "$(ls "$out"/*.png | wc -l | tr -d ' ') images in $out"
