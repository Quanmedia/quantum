Quantum Chat — portable bundle
===============================

Double-click to run:

  Linux/macOS:   ./start.sh
  Windows:       start.bat

This starts a tiny local HTTP server (miniserve, bundled) on
http://localhost:47821 and opens the app in your default browser.

Everything runs locally in your browser. The app only talks to the
Nostr relays you configure inside it. No telemetry, no phone home.

Why not just double-click the HTML file?
----------------------------------------
Modern browsers block camera access from file:// origins for security
reasons. Since Quantum Chat's paper-key import relies on scanning a QR
code with your camera, it needs to run over http(s). localhost counts
as a secure context, so this portable bundle works end-to-end — camera
included — without installing anything.

If you only need to send/receive text messages with a key you already
have, you can alternatively use quantum-chat.html (single file), which
works with a double-click but cannot scan QR codes.

Stopping the app
----------------
Linux/macOS: press Ctrl+C in the terminal where start.sh is running.
Windows: close the command prompt window that opened.

Files in this archive
---------------------
  start.sh / start.bat   launcher
  miniserve(.exe)        static HTTP server (https://github.com/svenstaro/miniserve)
  index.html, assets/    the Quantum Chat app itself
  README.txt             this file

License: MIT (Quantum Chat) + MIT (miniserve). Source:
  (this bundle was built from an anonymous fork of Quantum Chat)
  https://github.com/svenstaro/miniserve
