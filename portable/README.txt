Quantum Chat — portable bundle
===============================

Double-click to run:

  Linux/macOS:   ./start.sh
  Windows:       start.bat

This starts a tiny local HTTP server (miniserve, bundled) on
http://localhost:47821 and opens the app in your default browser.

Your keys and history are stored in the browser profile for this local
address. Moving the ZIP to another computer copies the app. Import your
paper shard on the new computer to join the same conversation.

For offline communication select Settings > Tylko LAN on both devices.
Use a common Wi-Fi network or hotspot that allows clients to reach each
other. Open the chat, select LAN and exchange the invitation and answer.
A new session requires a fresh exchange after restarting. To recover
history from another updated device with your shard, choose your own
participant name when creating the LAN invitation.

In internet mode Quantum can use Nostr relays, voice ICE servers and,
on request, GIPHY. The single-file HTML starts in LAN mode in a fresh
profile. If camera access is unavailable, paste the QR contents inside
the local application.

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
  https://github.com/quanmedia/quantum
  https://github.com/svenstaro/miniserve
