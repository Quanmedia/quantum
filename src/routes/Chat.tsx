import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { useAppStore } from "@/state/store";
import { Button } from "@/ui/components/Button";
import { GifPicker } from "@/ui/components/GifPicker";
import { formatGifMessage, parseGifMessage } from "@/gif/api";

export function Chat() {
  const { groupId = "" } = useParams();
  const openChat = useAppStore((s) => s.openChat);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const setNick = useAppStore((s) => s.setNick);
  const runtime = useAppStore((s) => s.chats[groupId]);

  const [text, setText] = useState("");
  const [showParticipants, setShowParticipants] = useState(false);
  const [showGifPicker, setShowGifPicker] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    openChat(groupId).catch(() => undefined);
  }, [groupId, openChat]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [runtime?.messages.length]);

  const sortedMessages = useMemo(() => {
    if (!runtime) return [];
    return [...runtime.messages].sort((a, b) => a.ts - b.ts);
  }, [runtime]);

  if (!runtime) {
    return (
      <div className="p-6 text-center text-terminal-dim">
        ładowanie czatu… <Link to="/" className="underline">wróć</Link>
      </div>
    );
  }

  const { chat } = runtime;

  function displayName(slug: string) {
    return chat.nicks[slug] ? `${chat.nicks[slug]} (@${slug})` : `@${slug}`;
  }

  async function onSend(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    setText("");
    try {
      await sendMessage(groupId, trimmed);
    } catch (err: any) {
      alert("send failed: " + err.message);
    }
  }

  async function onSendGif(url: string) {
    setShowGifPicker(false);
    try {
      await sendMessage(groupId, formatGifMessage(url));
    } catch (err: any) {
      alert("send failed: " + err.message);
    }
  }

  return (
    <div className="flex flex-col flex-1 min-h-0 max-w-3xl w-full mx-auto">
      <div className="border-b border-terminal-border px-4 py-2 flex items-center justify-between no-print shrink-0">
        <div className="min-w-0">
          <div className="text-terminal-accent text-sm">
            @{chat.mySlug}{" "}
            <span className="text-terminal-dim text-xs">
              · {chat.manifest.participants.length} osób
            </span>
          </div>
          <div className="text-[10px] text-terminal-dim font-mono truncate">
            {chat.groupId.slice(0, 32)}…
          </div>
        </div>
        <Button onClick={() => setShowParticipants((v) => !v)}>uczestnicy</Button>
      </div>

      {showParticipants && (
        <div className="panel m-2 p-3 text-xs no-print">
          <div className="uppercase tracking-wider text-terminal-dim mb-2">uczestnicy</div>
          <ul className="space-y-1">
            {chat.manifest.participants.map((p) => (
              <li key={p.slug} className="flex items-center gap-2">
                <span
                  className={
                    p.slug === chat.mySlug
                      ? "text-terminal-accent w-32"
                      : "text-terminal-fg w-32"
                  }
                >
                  @{p.slug}
                </span>
                <input
                  className="input flex-1"
                  placeholder="lokalny nick (opcjonalny)"
                  value={chat.nicks[p.slug] || ""}
                  onChange={(e) => setNick(groupId, p.slug, e.target.value)}
                />
              </li>
            ))}
          </ul>
          <div className="text-[10px] text-terminal-dim mt-2">
            slug jest immutable i kryptograficznie podpisany przez manifest. nick jest tylko
            twoim lokalnym przezwiskiem.
          </div>
        </div>
      )}

      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-1">
        {sortedMessages.length === 0 && (
          <div className="text-center text-terminal-dim text-sm py-8">
            brak wiadomości. ta konwersacja jest w pełni szyfrowana end-to-end.
          </div>
        )}
        {sortedMessages.map((m) => {
          const mine = m.fromSlug === chat.mySlug;
          return (
            <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[85%] px-3 py-1.5 border ${
                  mine
                    ? "border-terminal-accent text-terminal-accent"
                    : "border-terminal-border text-terminal-fg"
                }`}
              >
                <div className="text-[10px] uppercase tracking-wider text-terminal-dim">
                  {displayName(m.fromSlug)} ·{" "}
                  {new Date(m.ts).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </div>
                {(() => {
                  const gifUrl = parseGifMessage(m.text);
                  if (gifUrl) {
                    return (
                      <img
                        src={gifUrl}
                        alt="GIF"
                        className="max-w-full mt-1 rounded"
                        style={{ maxHeight: "200px" }}
                        loading="lazy"
                      />
                    );
                  }
                  return (
                    <div className="whitespace-pre-wrap break-words text-sm">
                      {m.text}
                    </div>
                  );
                })()}
              </div>
            </div>
          );
        })}
      </div>

      <form
        onSubmit={onSend}
        className="border-t border-terminal-border p-2 flex gap-2 no-print shrink-0 relative"
        style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))" }}
      >
        {showGifPicker && (
          <GifPicker
            onSelect={onSendGif}
            onClose={() => setShowGifPicker(false)}
          />
        )}
        <button
          type="button"
          onClick={() => setShowGifPicker((v) => !v)}
          className={`px-2 py-1 border text-xs font-bold self-end shrink-0 ${
            showGifPicker
              ? "border-terminal-accent text-terminal-accent"
              : "border-terminal-border text-terminal-dim hover:text-terminal-accent hover:border-terminal-accent"
          }`}
        >
          GIF
        </button>
        <textarea
          className="input flex-1 min-h-10 max-h-32 resize-none"
          placeholder="napisz wiadomość…"
          value={text}
          rows={1}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              onSend(e);
            }
          }}
        />
        <Button variant="primary" type="submit" disabled={!text.trim()}>
          wyślij
        </Button>
      </form>
    </div>
  );
}
