#!/usr/bin/env bash
# 編出簽好的 APK，放進 frontend/public/android/。commit 並推上 main 後，網站部署完，已安裝的 App 就會看到「有新版」。
# 先把 app/build.gradle 的 versionCode、versionName 加上去再跑。
# 簽章在 ~/.config/readflix/android-signing.properties；換了簽章，已經裝的人要先移除再裝。
set -euo pipefail
cd "$(dirname "$0")"
OUT=../frontend/public/android
[ -f ~/.config/readflix/android-signing.properties ] || { echo "沒有 Readflix 簽章，不能發布" >&2; exit 1; }
V=$(sed -n "s/.*versionName '\(.*\)'.*/\1/p" app/build.gradle); B=$(sed -n "s/.*versionCode \([0-9]*\).*/\1/p" app/build.gradle)
OLD=$(sed -n 's/.*"build":\([0-9]*\).*/\1/p' "$OUT/latest.json" 2>/dev/null || true)
[ "$B" -gt "${OLD:-0}" ] || { echo "versionCode $B 沒有比已發布的 $OLD 大" >&2; exit 1; }
export JAVA_HOME=${JAVA_HOME:-/opt/homebrew/opt/openjdk@17} ANDROID_HOME=${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}
./gradlew -q assembleRelease
APK=app/build/outputs/apk/release/app-release.apk
"$ANDROID_HOME"/build-tools/34.0.0/apksigner verify "$APK"
mkdir -p "$OUT"
cp "$APK" "$OUT/readflix.apk"
printf '{"version":"%s","build":%s,"file":"readflix.apk","sha256":"%s","size":%s}\n' \
  "$V" "$B" "$(shasum -a 256 "$APK" | cut -d' ' -f1)" "$(stat -f %z "$APK")" | tee "$OUT/latest.json"
