@echo off
REM Quantum Chat portable launcher (Windows).
REM Runs a tiny static HTTP server from this folder and opens the default
REM browser at http://localhost:47821. localhost is a secure context, so
REM WebCrypto + camera (QR scanning) work identically to the hosted version.

setlocal
cd /d "%~dp0"

set PORT=47821
set BIN=miniserve.exe

if not exist "%BIN%" (
    echo error: %BIN% not found in this folder
    echo ^(re-extract the portable archive, do not separate start.bat from miniserve.exe^)
    pause
    exit /b 1
)

echo Starting Quantum Chat at http://localhost:%PORT%/
echo Close this window to stop the server.

start "" http://localhost:%PORT%/

"%BIN%" --port %PORT% --interfaces 127.0.0.1 --index index.html --spa --hidden .
