#!/bin/bash
set -e

# Paths
ANDROID_JAR="/usr/lib/android-sdk/platforms/android-23/android.jar"
BUILD_TOOLS="/usr/lib/android-sdk/build-tools/debian"
PROJECT_DIR="/home/user/quantum/android-build"
BUILD_DIR="$PROJECT_DIR/build"

# Clean
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/gen" "$BUILD_DIR/obj" "$BUILD_DIR/apk"

echo "[1/6] Generating R.java..."
aapt package -f -m \
    -S "$PROJECT_DIR/res" \
    -J "$BUILD_DIR/gen" \
    -M "$PROJECT_DIR/AndroidManifest.xml" \
    -I "$ANDROID_JAR"

echo "[2/6] Compiling Java..."
javac -source 1.8 -target 1.8 \
    -bootclasspath "$ANDROID_JAR" \
    -classpath "$ANDROID_JAR" \
    -d "$BUILD_DIR/obj" \
    "$BUILD_DIR/gen/com/quantum/chat/R.java" \
    "$PROJECT_DIR/src/com/quantum/chat/MainActivity.java"

echo "[3/6] Converting to DEX..."
"$BUILD_TOOLS/dx" --dex \
    --output="$BUILD_DIR/classes.dex" \
    "$BUILD_DIR/obj"

echo "[4/6] Packaging APK..."
aapt package -f \
    -M "$PROJECT_DIR/AndroidManifest.xml" \
    -S "$PROJECT_DIR/res" \
    -A "$PROJECT_DIR/assets" \
    -I "$ANDROID_JAR" \
    -F "$BUILD_DIR/quantum-unaligned.apk"

# Add DEX to APK
cd "$BUILD_DIR"
# aapt doesn't add dex, we do it manually
cp quantum-unaligned.apk quantum-temp.apk
cd "$BUILD_DIR"
aapt add quantum-temp.apk classes.dex

echo "[5/6] Aligning APK..."
zipalign -f 4 "$BUILD_DIR/quantum-temp.apk" "$BUILD_DIR/quantum-chat-unsigned.apk"

echo "[6/6] Done!"
echo ""
ls -lh "$BUILD_DIR/quantum-chat-unsigned.apk"
echo ""
echo "Output: $BUILD_DIR/quantum-chat-unsigned.apk"
