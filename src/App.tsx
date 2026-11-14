import { useEffect } from "react";
import { Routes, Route, Link, useLocation, useNavigate } from "react-router-dom";
import { Home } from "./routes/Home";
import { NewChat } from "./routes/NewChat";
import { ImportShard } from "./routes/ImportShard";
import { Chat } from "./routes/Chat";
import { Distribute } from "./routes/Distribute";
import { Settings } from "./routes/Settings";
import { useAppStore } from "./state/store";
import { takePendingShardFromLocation } from "./crypto/shardUrl";

export default function App() {
  const init = useAppStore((s) => s.init);
  const importShard = useAppStore((s) => s.importShard);
  const initialized = useAppStore((s) => s.initialized);
  const initError = useAppStore((s) => s.initError);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    init().catch((err) => {
      console.error("init failed:", err);
    });
  }, [init]);

  // Auto-import shard from URL fragment (#z=... lub legacy #s=...). Triggered
  // by scanning a shard QR with the native phone camera, which opens the app
  // via a deep-link URL. We wait for the store to be initialized before
  // importing so listChats / openChat have a working transport.
  // takePendingShardFromLocation jest async (decompress przez DecompressionStream).
  useEffect(() => {
    if (!initialized) return;
    let cancelled = false;
    (async () => {
      try {
        const pending = await takePendingShardFromLocation();
        if (cancelled || !pending) return;
        pending.clear();
        const { payload } = pending;
        // Link ze skrawkiem może przyjść od kogokolwiek — nie importujemy
        // go po cichu. Użytkownik widzi, do jakiej grupy i jako kto dołącza.
        const ok = confirm(
          `zaimportować skrawek?\n\n` +
            `slot: @${payload.mySlug}\n` +
            `uczestnicy: ${payload.manifest.participants.map((p) => "@" + p.slug).join(", ")}\n` +
            `relaye: ${payload.manifest.relays.join(", ")}`,
        );
        if (!ok || cancelled) return;
        const groupId = await importShard(payload);
        if (cancelled) return;
        navigate(`/chat/${groupId}`, { replace: true });
      } catch (err: any) {
        if (cancelled) return;
        console.error("auto-import shard failed:", err);
        alert("nie udało się zaimportować skrawka z URL: " + (err?.message ?? err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialized, importShard, navigate]);

  // The chat route uses an internal scroll container (messages list) and a
  // fixed bottom input bar. Every other route is normal-flow content that
  // should scroll the whole page when it overflows.
  const isChatRoute = location.pathname.startsWith("/chat/");

  return (
    <div className="h-full flex flex-col">
      <header className="border-b border-terminal-border px-4 py-3 flex items-center justify-between no-print shrink-0">
        <Link
          to="/"
          className="text-terminal-accent font-bold uppercase tracking-widest flex items-center gap-2"
        >
          <img
            src={`${import.meta.env.BASE_URL}snake.svg`}
            alt=""
            aria-hidden="true"
            className="h-5 w-auto select-none"
            style={{ imageRendering: "pixelated" }}
            draggable={false}
          />
          Quantum
        </Link>
        <nav className="text-xs uppercase tracking-wider flex gap-4">
          <Link
            to="/"
            className={location.pathname === "/" ? "text-terminal-accent" : "text-terminal-dim"}
          >
            chats
          </Link>
          <Link
            to="/distribute"
            className={
              location.pathname === "/distribute"
                ? "text-terminal-accent"
                : "text-terminal-dim"
            }
          >
            distribute
          </Link>
          <Link
            to="/settings"
            className={
              location.pathname === "/settings" ? "text-terminal-accent" : "text-terminal-dim"
            }
          >
            settings
          </Link>
        </nav>
      </header>

      {initError && (
        <div className="panel m-2 p-3 text-xs text-terminal-err border-terminal-err no-print">
          błąd uruchamiania: {initError}
        </div>
      )}

      <main
        className={`flex-1 flex flex-col min-h-0 ${
          isChatRoute ? "overflow-hidden" : "overflow-y-auto"
        }`}
      >
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/new" element={<NewChat />} />
          <Route path="/import" element={<ImportShard />} />
          <Route path="/chat/:groupId" element={<Chat />} />
          <Route path="/distribute" element={<Distribute />} />
          <Route path="/settings" element={<Settings />} />
        </Routes>
      </main>
    </div>
  );
}
