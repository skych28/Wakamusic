#!/bin/bash
set -e
xcrun clang -O2 -fobjc-arc -fblocks -mmacosx-version-min=14.4 -framework Cocoa -framework CoreAudio -framework AVFoundation native/Wakamusic.m -o work/build.nosync/Wakamusic
