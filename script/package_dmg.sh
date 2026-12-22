#!/usr/bin/env bash
# Build the Mac app and package it as a drag-to-Applications disk image.
set -euo pipefail

APP_DISPLAY_NAME="The Cheetah & The Peach"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_BUNDLE="$ROOT_DIR/releases/native/$APP_DISPLAY_NAME.app"
OUT_DIR="$ROOT_DIR/releases/dmg"

"$ROOT_DIR/script/build_and_run.sh" --build

VERSION="$(/usr/bin/plutil -extract CFBundleShortVersionString raw "$APP_BUNDLE/Contents/Info.plist")"
ARCH="$(/usr/bin/lipo -archs "$APP_BUNDLE/Contents/MacOS/CheetahAndPeachNative" | tr ' ' '-')"
DMG="$OUT_DIR/The-Cheetah-and-The-Peach-$VERSION-mac-$ARCH.dmg"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/cheetah-dmg.XXXXXX")"
MOUNT="$WORK/mount"
cleanup() {
  /usr/bin/hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || true
  # Never recurse into an image that is still mounted.
  if ! /sbin/mount | grep -qF "$WORK/mount"; then rm -rf "$WORK"; fi
}
trap cleanup EXIT

mkdir -p "$WORK/stage" "$MOUNT" "$OUT_DIR"
/usr/bin/ditto "$APP_BUNDLE" "$WORK/stage/$APP_DISPLAY_NAME.app"
ln -s /Applications "$WORK/stage/Applications"

rm -f "$DMG" "$DMG.sha256"
/usr/bin/hdiutil create -volname "$APP_DISPLAY_NAME" -srcfolder "$WORK/stage" \
  -fs HFS+ -format UDZO -imagekey zlib-level=9 "$DMG"

# Check the image as the person opening it will see it.
/usr/bin/hdiutil verify -quiet "$DMG"
/usr/bin/hdiutil attach "$DMG" -readonly -nobrowse -noautoopen -mountpoint "$MOUNT" -quiet
/usr/bin/codesign --verify --deep --strict "$MOUNT/$APP_DISPLAY_NAME.app"
diff -qr "$ROOT_DIR/dist" "$MOUNT/$APP_DISPLAY_NAME.app/Contents/Resources/app/webapp"
[ "$(readlink "$MOUNT/Applications")" = "/Applications" ]
/usr/bin/hdiutil detach "$MOUNT" -quiet

(cd "$OUT_DIR" && /usr/bin/shasum -a 256 "$(basename "$DMG")" | tee "$(basename "$DMG").sha256")
printf 'Packaged and verified: %s\n' "$DMG"
