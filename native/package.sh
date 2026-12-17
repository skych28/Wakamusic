#!/bin/bash
set -euo pipefail
B=work/build.nosync
T=$(mktemp -d /private/tmp/wakamusic-build.XXXXXX)
echo "$T" > "$B/stage-path"
D="$T/Wakamusic.app/Contents"
W="$B/Wakamusic for Windows"
mkdir -p "$D/MacOS" "$D/Resources/app/runtime" "$B/Wakamusic.iconset" "$W/app/runtime"
bash native/build.sh
xcrun clang -fobjc-arc -framework Cocoa native/Icon.m -o "$B/icon"
"$B/icon"
iconutil -c icns "$B/Wakamusic.iconset" -o "$D/Resources/Wakamusic.icns"
cp "$B/Wakamusic" "$D/MacOS/Wakamusic"
cp native/Info.plist "$D/"
cp "$B/node" "$B/runtimes/node-v24.24.0-darwin-arm64/LICENSE" "$D/Resources/app/runtime/"
cp "$B/runtimes/node-v24.24.0-win-x64/"{node.exe,LICENSE} "$W/app/runtime/"
ditto "$B/app/node_modules" "$D/Resources/app/node_modules"
ditto "$B/win/node_modules" "$W/app/node_modules"
for dest in "$D/Resources/app" "$W/app"; do
    cp app/*.mjs app/package*.json "$dest/"
    ditto app/public "$dest/public"
done
cp native/guide.txt "$D/Resources/Read me.txt"
cp native/guide.txt "$W/Read me.txt"
awk '{ sub(/\r$/,""); print $0 "\r" }' native/start.cmd > "$W/Start Wakamusic.cmd"
/usr/bin/xattr -cr "$T/Wakamusic.app"
codesign --force --sign - "$T/Wakamusic.app"
codesign --verify --strict "$T/Wakamusic.app"
echo 'Mac ready'
ditto -c -k --norsrc --noextattr --noqtn --keepParent "$T/Wakamusic.app" "$B/Wakamusic-macOS-arm64.zip"
python3 - <<'PY'
from pathlib import Path
import zipfile
base=Path("work/build.nosync")
with zipfile.ZipFile(base / "Wakamusic-Windows-11-x64.zip","w",zipfile.ZIP_DEFLATED,compresslevel=5) as z:
 for f in sorted((base/"Wakamusic for Windows").rglob('*')):
  if f.is_file() and not any(i in f.parts for i in ['linux-x64','.DS_Store']) and f.suffix!='.map':
   z.write(f,f.relative_to(base))
PY
