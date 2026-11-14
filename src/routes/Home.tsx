import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useAppStore } from "@/state/store";
import { Button } from "@/ui/components/Button";
import { previewText } from "@/media/parse";

export function Home() {
  const chatsMap = useAppStore((s) => s.chats);
  const sorted = useMemo(
    () =>
      Object.values(chatsMap).sort((a, b) => b.chat.createdAt - a.chat.createdAt),
    [chatsMap],
  );

  return (
    <div className="p-4 max-w-2xl w-full mx-auto flex flex-col gap-4">
      <img
        src={`${import.meta.env.BASE_URL}logo.png`}
        alt="Quantum — don't tread on freedom"
        className="w-full max-w-lg mx-auto my-2 select-none"
        style={{ imageRendering: "pixelated" }}
        draggable={false}
      />

      <div className="flex gap-2">
        <Link to="/new" className="flex-1">
          <Button variant="primary" className="w-full">
            + nowy czat
          </Button>
        </Link>
        <Link to="/import" className="flex-1">
          <Button className="w-full">⌖ importuj skrawek</Button>
        </Link>
      </div>

      <div className="flex flex-col gap-2">
        {sorted.length === 0 && (
          <div className="panel p-6 text-center text-terminal-dim text-sm">
            brak czatów. utwórz nowy lub zaimportuj skrawek z papierowej kartki.
          </div>
        )}
        {sorted.map(({ chat, messages }) => {
          // ostatnia wiadomość wg czasu (pomijamy te, które nic nie pokazują)
          const last = [...messages]
            .sort((a, b) => a.ts - b.ts)
            .reverse()
            .find((m) => previewText(m.text) !== "");
          return (
            <Link
              to={`/chat/${chat.groupId}`}
              key={chat.groupId}
              className="panel p-3 hover:border-terminal-accent transition-colors block"
            >
              <div className="flex justify-between items-start">
                <div className="flex-1 min-w-0">
                  <div className="text-terminal-accent font-bold">
                    @{chat.mySlug}{" "}
                    <span className="text-terminal-dim text-xs">
                      · {chat.manifest.participants.length} osób
                    </span>
                  </div>
                  <div className="text-xs text-terminal-dim font-mono truncate">
                    {chat.groupId.slice(0, 24)}…
                  </div>
                  {last && (
                    <div className="text-xs text-terminal-fg/80 truncate mt-1">
                      <span className="text-terminal-dim">@{last.fromSlug}:</span>{" "}
                      {previewText(last.text).slice(0, 200)}
                    </div>
                  )}
                </div>
              </div>
            </Link>
          );
        })}
      </div>

      <div className="text-[10px] text-terminal-dim text-center mt-4">
        wszystko lokalnie · klucze nigdy nie opuszczają urządzenia · bez kont
      </div>
    </div>
  );
}
