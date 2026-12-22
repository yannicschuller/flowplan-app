#!/bin/bash
# Takes the App Store screenshots of the watch app in a 46 mm simulator
# (416×496): every screen in every language, as <locale>/NN-name-watch.png.
# Usage: tools/watch-snapshots/run.sh <app> <out folder>
set -euo pipefail
app="$1"
out="$(mkdir -p "$2" && cd "$2" && pwd)"
here="$(cd "$(dirname "$0")" && pwd)"
id=app.flowplan.watch-snapshots
runtime="$(xcrun simctl list runtimes available -j | python3 -c 'import json,sys; r=[x for x in json.load(sys.stdin)["runtimes"] if x["platform"]=="watchOS"]; print(sorted(r, key=lambda x: [int(p) for p in x["version"].split(".")])[-1]["identifier"])')"
devtype="$(xcrun simctl list devicetypes -j | python3 -c '
import json, re, sys
t = [x for x in json.load(sys.stdin)["devicetypes"] if re.fullmatch(r"Apple Watch Series \d+ \(46mm\)", x["name"])]
print(max(t, key=lambda x: int(x["name"].split()[3]))["identifier"])')"
echo "runtime $runtime, device $devtype"
udid="$(xcrun simctl create watch-snapshots "$devtype" "$runtime")"
trap 'xcrun simctl shutdown "$udid" >/dev/null 2>&1 || true; xcrun simctl delete "$udid" >/dev/null 2>&1 || true' EXIT
xcrun simctl boot "$udid"
xcrun simctl bootstatus "$udid" -b
xcrun simctl status_bar "$udid" override --time "10:09" 2>/dev/null || echo "The clock shows the runner's time."
xcrun simctl install "$udid" "$app"
first=1
while read -r locale; do
  [ -n "$locale" ] || continue
  mkdir -p "$out/$locale"
  n=0
  for screen in today agenda time chat home; do
    n=$((n + 1))
    SIMCTL_CHILD_SHOT_SCREEN="$screen" SIMCTL_CHILD_SHOT_SNAPSHOT="$(node "$here/content.mjs" "$locale")" \
      xcrun simctl launch --terminate-running-process "$udid" "$id" -AppleLanguages "($locale)" -AppleLocale "${locale/-/_}" >/dev/null
    # The very first launch in a new simulator takes longer.
    if [ -n "$first" ]; then sleep 25; first=""; else sleep 5; fi
    file="$out/$locale/0$n-$screen-watch.png"
    xcrun simctl io "$udid" screenshot --type=png --mask=ignored "$file" >/dev/null 2>&1
    # App Store Connect takes no alpha channel.
    sips -s format bmp "$file" --out "$file.bmp" >/dev/null
    sips -s format png "$file.bmp" --out "$file" >/dev/null
    rm "$file.bmp"
  done
done < <(node "$here/content.mjs" --locales; echo)
sips -g pixelWidth -g pixelHeight -g hasAlpha "$out/en-US/01-today-watch.png"
echo "$(find "$out" -name '*.png' | wc -l | tr -d ' ') images in $out"
