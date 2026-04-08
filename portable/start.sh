#!/bin/sh
# Quantum Chat portable launcher (POSIX).
# Runs a tiny static HTTP server from this folder and opens the default
# browser at http://localhost:47821. localhost is a secure context, so
# WebCrypto + camera (QR scanning) work identically to the hosted version.

set -e

DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"

PORT=47821
BIN="./miniserve"

if [ ! -x "$BIN" ]; then
    echo "error: $BIN not found or not executable" >&2
    echo "(re-extract the portable archive, do not separate start.sh from miniserve)" >&2
    exit 1
fi

# Start miniserve in background, SPA mode serves index.html for unknown routes.
"$BIN" \
    --port "$PORT" \
    --interfaces 127.0.0.1 \
    --index index.html \
    --spa \
    --hidden \
    . \
    >/dev/null 2>&1 &
SERVER_PID=$!

# Give the server a moment to bind.
sleep 1

URL="http://localhost:$PORT/"
echo "Quantum Chat running at $URL"
echo "Press Ctrl+C to stop."

if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$URL" >/dev/null 2>&1 || true
elif command -v open >/dev/null 2>&1; then
    open "$URL" >/dev/null 2>&1 || true
fi

trap 'kill $SERVER_PID 2>/dev/null || true; exit 0' INT TERM
wait "$SERVER_PID"
