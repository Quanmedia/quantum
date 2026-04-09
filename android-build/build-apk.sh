#!/bin/bash
set -e

# Paths
ANDROID_JAR="/usr/lib/android-sdk/platforms/android-23/android.jar"
BUILD_TOOLS="/usr/lib/android-sdk/build-tools/debian"
PROJECT_DIR="/home/user/quantum/android-build"
BUILD_DIR="$PROJECT_DIR/build"
KEYSTORE="$PROJECT_DIR/debug.keystore"

# Clean
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/gen" "$BUILD_DIR/obj" "$BUILD_DIR/apk"

echo "[1/7] Generating R.java..."
aapt package -f -m \
    -S "$PROJECT_DIR/res" \
    -J "$BUILD_DIR/gen" \
    -M "$PROJECT_DIR/AndroidManifest.xml" \
    -I "$ANDROID_JAR"

echo "[2/7] Compiling Java..."
javac -source 1.8 -target 1.8 \
    -bootclasspath "$ANDROID_JAR" \
    -classpath "$ANDROID_JAR" \
    -d "$BUILD_DIR/obj" \
    "$BUILD_DIR/gen/com/quantum/chat/R.java" \
    "$PROJECT_DIR/src/com/quantum/chat/MainActivity.java"

echo "[3/7] Converting to DEX..."
"$BUILD_TOOLS/dx" --dex \
    --output="$BUILD_DIR/classes.dex" \
    "$BUILD_DIR/obj"

echo "[4/7] Packaging APK..."
aapt package -f \
    -M "$PROJECT_DIR/AndroidManifest.xml" \
    -S "$PROJECT_DIR/res" \
    -A "$PROJECT_DIR/assets" \
    -I "$ANDROID_JAR" \
    -F "$BUILD_DIR/quantum-unaligned.apk"

# Add DEX to APK
cd "$BUILD_DIR"
aapt add quantum-unaligned.apk classes.dex

echo "[5/7] Aligning APK..."
zipalign -f 4 "$BUILD_DIR/quantum-unaligned.apk" "$BUILD_DIR/quantum-chat-aligned.apk"

echo "[6/7] Signing APK with debug key..."
apksigner sign \
    --ks "$KEYSTORE" \
    --ks-pass pass:android \
    --ks-key-alias androiddebugkey \
    --key-pass pass:android \
    --out "$BUILD_DIR/quantum-chat.apk" \
    "$BUILD_DIR/quantum-chat-aligned.apk"

echo "[7/7] Verifying signature..."
apksigner verify --verbose "$BUILD_DIR/quantum-chat.apk" 2>&1 | head -5

# Copy to project root
cp "$BUILD_DIR/quantum-chat.apk" "$PROJECT_DIR/../quantum-chat.apk"

echo ""
echo "Done!"
ls -lh "$PROJECT_DIR/../quantum-chat.apk"
echo ""
echo "Output: quantum-chat.apk (debug-signed, installable on any device)"
