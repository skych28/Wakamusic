#!/bin/bash
set -euo pipefail
B=work/build.nosync
mkdir -p "$B"/{app,win,runtimes}
for target in app win; do cp app/package*.json "$B/$target/"; done
(cd "$B/app" && npm ci --ignore-scripts --os=darwin --cpu=arm64)
(cd "$B/win" && npm ci --ignore-scripts --os=win32 --cpu=x64)
cd "$B/runtimes"
for file in node-v24.24.0-darwin-arm64.tar.gz node-v24.24.0-win-x64.zip; do
  curl -fLO "https://nodejs.org/dist/v24.24.0/$file"
done
shasum -a 256 -c <<'HASH'
a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14  node-v24.24.0-darwin-arm64.tar.gz
97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc  node-v24.24.0-win-x64.zip
HASH
tar -xzf node-v24.24.0-darwin-arm64.tar.gz node-v24.24.0-darwin-arm64/{bin/node,LICENSE}
cp node-v24.24.0-darwin-arm64/bin/node ../node
unzip -o node-v24.24.0-win-x64.zip node-v24.24.0-win-x64/{node.exe,LICENSE}
