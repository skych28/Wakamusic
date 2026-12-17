#!/bin/zsh
set -eu
cd "$(dirname "$0")"
app="$HOME/Applications/Wakamusic.app"
if [[ ! -d "$app" ]]; then
  mkdir -p "$HOME/Applications"
  /usr/bin/ditto -xk "../Wakamusic-macOS-arm64.zip" "$HOME/Applications"
fi
/usr/bin/open "$app"
