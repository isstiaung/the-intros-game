#!/bin/bash
# Builds the probe APK with the bare SDK tools — no Gradle, no Android Studio.
set -euo pipefail
cd "$(dirname "$0")"
SDK=${ANDROID_HOME:?set ANDROID_HOME}
BT=$SDK/build-tools/36.0.0
JAR=$SDK/platforms/android-35/android.jar

rm -rf build && mkdir -p build/classes build/dex
"$BT/aapt2" link -o build/base.apk -I "$JAR" --manifest AndroidManifest.xml \
  --min-sdk-version 26 --target-sdk-version 35 --version-code 2 --version-name 0.2 --debug-mode
javac --release 17 -classpath "$JAR" -d build/classes $(find src ../engine/src/main/java -name '*.java')
"$BT/d8" --min-api 26 --lib "$JAR" --output build/dex $(find build/classes -name '*.class')
cp build/base.apk build/unaligned.apk
(cd build/dex && zip -q -j ../unaligned.apk classes.dex)
"$BT/zipalign" -f -p 4 build/unaligned.apk build/aligned.apk
"$BT/apksigner" sign --ks "$HOME/.android/debug.keystore" --ks-pass pass:android --key-pass pass:android \
  --ks-key-alias androiddebugkey --out build/intros-probe.apk build/aligned.apk
echo "built $(pwd)/build/intros-probe.apk"
