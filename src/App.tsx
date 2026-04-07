import { useEffect } from "react";
import { Routes, Route, Link, useLocation } from "react-router-dom";
import { Home } from "./routes/Home";
import { NewChat } from "./routes/NewChat";
import { ImportShard } from "./routes/ImportShard";
import { Chat } from "./routes/Chat";
import { Settings } from "./routes/Settings";
import { useAppStore } from "./state/store";

export default function App() {
  const init = useAppStore((s) => s.init);
  const location = useLocation();

  useEffect(() => {
    init().catch((err) => {
      console.error("init failed:", err);
    });
  }, [init]);

  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-terminal-border px-4 py-3 flex items-center justify-between no-print">
        <Link to="/" className="text-terminal-accent font-bold uppercase tracking-widest">
          ▣ quantum
        </Link>
        <nav className="text-xs uppercase tracking-wider flex gap-4">
          <Link
            to="/"
            className={location.pathname === "/" ? "text-terminal-accent" : "text-terminal-dim"}
          >
            chats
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

      <main className="flex-1 flex flex-col">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/new" element={<NewChat />} />
          <Route path="/import" element={<ImportShard />} />
          <Route path="/chat/:groupId" element={<Chat />} />
          <Route path="/settings" element={<Settings />} />
        </Routes>
      </main>
    </div>
  );
}
