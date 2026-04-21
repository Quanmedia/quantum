import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useParams, Link } from "react-router-dom";
import { useAppStore, type RtcSession, PRESENCE_ONLINE_THRESHOLD_MS } from "@/state/store";
import { Button } from "@/ui/components/Button";
import { GifPicker } from "@/ui/components/GifPicker";
import { formatGifMessage, parseGifMessage } from "@/gif/api";
import { parseStructured, isFile, isVoice } from "@/media/parse";
import { FILE_WARN_SIZE, FILE_DANGER_SIZE, formatFileSize } from "@/media/types";
import { FileMessage } from "@/ui/components/FileMessage";
import { VoiceMessage } from "@/ui/components/VoiceMessage";
import { VoiceRecorder } from "@/ui/components/VoiceRecorder";
import { VoiceCall, type CallState } from "@/ui/components/VoiceCall";

export function Chat() {
  const { groupId = "" } = useParams();
  const openChat = useAppStore((s) => s.openChat);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const sendFile = useAppStore((s) => s.sendFile);
  const sendVoice = useAppStore((s) => s.sendVoice);
  const startCall = useAppStore((s) => s.startCall);
  const answerCall = useAppStore((s) => s.answerCall);
  const endCall = useAppStore((s) => s.endCall);
  const toggleMute = useAppStore((s) => s.toggleMute);
  const setNick = useAppStore((s) => s.setNick);
  const runtime = useAppStore((s) => s.chats[groupId]);
  const rtcSessions = useAppStore((s) => s.rtcSessions);

  const [text, setText] = useState("");
  const [showParticipants, setShowParticipants] = useState(false);
  const [showGifPicker, setShowGifPicker] = useState(false);
  const [sending, setSending] = useState(false);
  // Tick, który odświeża widok obecności co ~10s - inaczej peer który
  // zamilkł nie zgasłby na UI, bo żadne store'owe zdarzenie nie trigger'uje
  // re-rendera samym upływem czasu.
  const [nowTick, setNowTick] = useState(() => Date.now());
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);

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

  // Active call for this group
  const activeCall = useMemo((): (RtcSession & { _callState: CallState }) | null => {
    for (const s of Object.values(rtcSessions)) {
      if (s.groupId === groupId && s.state !== "ended") {
        return {
          ...s,
          _callState: {
            sessionId: s.id,
            peerSlug: s.peerSlug,
            direction: s.direction,
            state: s.state,
            muted: s.muted,
            remoteStream: s.remoteStream,
          },
        };
      }
    }
    return null;
  }, [rtcSessions, groupId]);

  const onFilePicked = useCallback(async (files: FileList | null) => {
    if (!files?.length) return;
    const file = files[0];

    if (file.size > FILE_DANGER_SIZE) {
      if (!confirm(
        `Plik "${file.name}" (${formatFileSize(file.size)}) jest bardzo duzy.\n` +
        `Relay moze go odrzucic. Wyslac mimo to?`
      )) return;
    } else if (file.size > FILE_WARN_SIZE) {
      if (!confirm(
        `Plik "${file.name}" (${formatFileSize(file.size)}) jest spory.\n` +
        `Wysylanie moze trwac dluzej. Kontynuowac?`
      )) return;
    }

    setSending(true);
    try {
      await sendFile(groupId, file);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      alert("Blad wysylania pliku: " + msg);
    } finally {
      setSending(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }, [groupId, sendFile]);

  const onVoiceRecorded = useCallback(async (blob: Blob, duration: number) => {
    setSending(true);
    try {
      await sendVoice(groupId, blob, duration);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      alert("Blad wysylania glosu: " + msg);
    } finally {
      setSending(false);
    }
  }, [groupId, sendVoice]);

  if (!runtime) {
    return (
      <div className="p-6 text-center text-terminal-dim">
        ladowanie czatu... <Link to="/" className="underline">wroc</Link>
      </div>
    );
  }

  const { chat } = runtime;

  function displayName(slug: string) {
    return chat.nicks[slug] ? `${chat.nicks[slug]} (@${slug})` : `@${slug}`;
  }

  function isOnline(slug: string): boolean {
    // Własny slug traktujemy jako online póki czat jest otwarty - heartbeat
    // leci co 25s, ale nie chcemy migotania między wysyłkami.
    if (slug === chat.mySlug) return !!runtime.unsubscribe;
    const last = runtime.presence[slug] || 0;
    return nowTick - last < PRESENCE_ONLINE_THRESHOLD_MS;
  }

  const onlineCount = chat.manifest.participants.reduce(
    (n, p) => (isOnline(p.slug) ? n + 1 : n),
    0,
  );
  const offlineCount = chat.manifest.participants.length - onlineCount;

  async function onSend(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    setText("");
    try {
      await sendMessage(groupId, trimmed);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      alert("send failed: " + msg);
    }
  }

  async function onSendGif(url: string) {
    setShowGifPicker(false);
    try {
      await sendMessage(groupId, formatGifMessage(url));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      alert("send failed: " + msg);
    }
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    onFilePicked(e.dataTransfer.files);
  }

  function onDragOver(e: React.DragEvent) {
    e.preventDefault();
  }

  // Render a single message bubble content
  function renderMessageContent(m: { text: string }, mine: boolean) {
    // GIF
    const gifUrl = parseGifMessage(m.text);
    if (gifUrl) {
      return (
        <img
          src={gifUrl}
          alt="GIF"
          className="max-w-full mt-1 rounded"
          style={{ maxHeight: 200 }}
          loading="lazy"
        />
      );
    }
    // Structured (file / voice)
    const structured = parseStructured(m.text);
    if (structured) {
      if (isFile(structured)) {
        return <FileMessage file={structured} mine={mine} />;
      }
      if (isVoice(structured)) {
        return <VoiceMessage voice={structured} mine={mine} />;
      }
      // Unknown structured type — show nothing (e.g. signal that slipped through)
      return null;
    }
    // Plain text
    return (
      <div className="whitespace-pre-wrap break-words text-sm">
        {m.text}
      </div>
    );
  }

  return (
    <div
      className="flex flex-col flex-1 min-h-0 max-w-3xl w-full mx-auto"
      onDrop={onDrop}
      onDragOver={onDragOver}
    >
      {/* Header */}
      <div className="border-b border-terminal-border px-4 py-2 flex items-center justify-between no-print shrink-0">
        <div className="min-w-0">
          <div className="text-terminal-accent text-sm">
            @{chat.mySlug}{" "}
            <span className="text-terminal-dim text-xs">
              · {chat.manifest.participants.length} osob ·{" "}
            </span>
            <span
              className={
                onlineCount === chat.manifest.participants.length
                  ? "text-green-400 text-xs"
                  : onlineCount > 1
                    ? "text-yellow-400 text-xs"
                    : "text-terminal-dim text-xs"
              }
              title={`${onlineCount} online, ${offlineCount} offline`}
            >
              {onlineCount}/{chat.manifest.participants.length} online
            </span>
          </div>
          <div className="text-[10px] text-terminal-dim font-mono truncate">
            {chat.groupId.slice(0, 32)}...
          </div>
        </div>
        <div className="flex gap-2">
          {chat.manifest.participants.length === 2 && !activeCall && (
            <Button
              onClick={() => {
                const peer = chat.manifest.participants.find((p) => p.slug !== chat.mySlug);
                if (peer) startCall(groupId, peer.slug).catch((err: unknown) => {
                  const msg = err instanceof Error ? err.message : String(err);
                  alert("Blad polaczenia: " + msg);
                });
              }}
            >
              CALL
            </Button>
          )}
          <Button onClick={() => setShowParticipants((v) => !v)}>uczestnicy</Button>
        </div>
      </div>

      {/* Participants panel */}
      {showParticipants && (
        <div className="panel m-2 p-3 text-xs no-print">
          <div className="uppercase tracking-wider text-terminal-dim mb-2">uczestnicy</div>
          <ul className="space-y-1">
            {chat.manifest.participants.map((p) => {
              const online = isOnline(p.slug);
              return (
                <li key={p.slug} className="flex items-center gap-2">
                  <span
                    className={`inline-block w-2 h-2 rounded-full shrink-0 ${
                      online ? "bg-green-400" : "bg-terminal-dim opacity-50"
                    }`}
                    title={online ? "online" : "offline"}
                    aria-label={online ? "online" : "offline"}
                  />
                  <span
                    className={
                      p.slug === chat.mySlug
                        ? "text-terminal-accent w-32"
                        : online
                          ? "text-terminal-fg w-32"
                          : "text-terminal-dim w-32"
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
                  {p.slug !== chat.mySlug && chat.manifest.participants.length > 2 && !activeCall && (
                    <button
                      className="text-[10px] text-terminal-dim hover:text-terminal-accent border border-terminal-border px-1"
                      onClick={() => startCall(groupId, p.slug).catch((err: unknown) => {
                        const msg = err instanceof Error ? err.message : String(err);
                        alert("Blad: " + msg);
                      })}
                    >
                      CALL
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="text-[10px] text-terminal-dim mt-2">
            slug jest immutable i kryptograficznie podpisany przez manifest. nick jest tylko
            twoim lokalnym przezwiskiem. zielona kropka = peer aktywny na wspolnym relayu
            w ciagu ostatniej minuty.
          </div>
        </div>
      )}

      {/* Sync disclaimer — widoczny dopóki ktokolwiek jest offline. */}
      {offlineCount > 0 && (
        <div className="mx-2 mt-2 px-3 py-2 border border-yellow-400/40 bg-yellow-400/5 text-[11px] text-yellow-400 no-print">
          uwaga: transport jest ephemeralny (kind 20000 na relayach nostra).
          tylko peer-y z otwartym czatem dostaja wiadomosci na zywo — offline peer-y
          NIE zsynchronizuja ich pozniej.{" "}
          {offlineCount === 1
            ? `1 uczestnik jest teraz offline.`
            : `${offlineCount} uczestnikow jest teraz offline.`}
        </div>
      )}

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-1">
        {sortedMessages.length === 0 && (
          <div className="text-center text-terminal-dim text-sm py-8">
            brak wiadomosci. ta konwersacja jest w pelni szyfrowana end-to-end.
          </div>
        )}
        {sortedMessages.map((m) => {
          const mine = m.fromSlug === chat.mySlug;
          const content = renderMessageContent(m, mine);
          if (content === null) return null; // hidden message (e.g. signal)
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
                {content}
              </div>
            </div>
          );
        })}
      </div>

      {/* Input bar */}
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

        {/* Hidden file input */}
        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          onChange={(e) => onFilePicked(e.target.files)}
        />

        {/* File button */}
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={sending}
          className="px-2 py-1 border border-terminal-border text-terminal-dim text-xs font-bold self-end shrink-0 hover:text-terminal-accent hover:border-terminal-accent disabled:opacity-30"
          title="Wyslij plik"
        >
          FILE
        </button>

        {/* GIF button */}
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

        {/* Voice recorder */}
        <VoiceRecorder onRecorded={onVoiceRecorded} disabled={sending} />

        <textarea
          className="input flex-1 min-h-10 max-h-32 resize-none"
          placeholder="napisz wiadomosc..."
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
        <Button variant="primary" type="submit" disabled={!text.trim() || sending}>
          wyslij
        </Button>
      </form>

      {/* Voice call overlay */}
      {activeCall && (
        <VoiceCall
          call={activeCall._callState}
          mySlug={chat.mySlug}
          onAnswer={() => answerCall(activeCall.id)}
          onHangup={() => endCall(activeCall.id)}
          onToggleMute={() => toggleMute(activeCall.id)}
        />
      )}
    </div>
  );
}
