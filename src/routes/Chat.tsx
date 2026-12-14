import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useParams, Link } from "react-router-dom";
import { useAppStore, type RtcSession } from "@/state/store";
import { Button } from "@/ui/components/Button";
import { GifPicker } from "@/ui/components/GifPicker";
import { formatGifMessage, parseGifMessage } from "@/gif/api";
import { parseStructured, isFile, isVoice } from "@/media/parse";
import { FILE_WARN_SIZE, FILE_DANGER_SIZE, formatFileSize } from "@/media/types";
import { FileMessage } from "@/ui/components/FileMessage";
import { VoiceMessage } from "@/ui/components/VoiceMessage";
import { VoiceRecorder } from "@/ui/components/VoiceRecorder";
import { VoiceCall, type CallState } from "@/ui/components/VoiceCall";
import { ErrorBoundary } from "@/ui/components/ErrorBoundary";
import { LanPairing } from "@/ui/components/LanPairing";
import { computeTopicId } from "@/crypto/manifest";
import type { StoredMessage } from "@/storage/db";

function RemoteGif({ url, lanOnly }: { url: string; lanOnly: boolean }) {
  const [visible, setVisible] = useState(false);
  if (lanOnly) return <span>GIF z GIPHY · niedostępny w trybie LAN</span>;
  if (!visible) return <button type="button" className="underline" onClick={() => setVisible(true)}>
    Pobierz GIF z GIPHY
  </button>;
  return <img src={url} alt="GIF" referrerPolicy="no-referrer" className="max-w-full mt-1 rounded" style={{ maxHeight: 200 }} />;
}

/** Znaczek stanu doręczenia przy wiadomości wychodzącej. */
function DeliveryMark({ m, total, onRetry }: { m: StoredMessage; total: number; onRetry: () => void }) {
  const acked = m.ackedBy?.length ?? 0;
  if (m.error === "expired" && m.status === "failed") {
    return <span className="text-terminal-err">minął czas na doręczenie</span>;
  }
  if (m.progress && m.status === "sending" && m.progress.done < m.progress.total) {
    return (
      <span className="text-terminal-dim" title="wysyłanie w kawałkach">
        {m.progress.done}/{m.progress.total}
      </span>
    );
  }
  switch (m.status) {
    case "sending":
      return <span className="text-terminal-dim" title="wysyłanie...">…</span>;
    case "failed":
      return (
        <button
          type="button"
          onClick={onRetry}
          className="text-terminal-err underline"
          title={`żaden relay nie przyjął wiadomości — ponawiam automatycznie. ${m.error ?? ""}`}
        >
          ⚠ nie wysłano · ponów
        </button>
      );
    case "delivered":
      return <span className="text-terminal-accent" title="co najmniej jedno urządzenie każdego odbiorcy potwierdziło odbiór">✓✓</span>;
    case "sent":
      return (
        <span
          className="text-terminal-dim"
          title={
            acked > 0
              ? `doręczono do: ${m.ackedBy!.join(", ")}`
              : "wysłano przez dostępne łącze, oczekiwanie na potwierdzenie uczestnika"
          }
        >
          ✓{total > 1 && acked > 0 ? ` ${acked}/${total}` : ""}
        </span>
      );
    default:
      return null;
  }
}

function lastSeenLabel(ts: number | undefined): string | null {
  if (!ts) return null;
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 90) return "online";
  if (s < 3600) return `${Math.round(s / 60)} min temu`;
  return `${Math.round(s / 3600)} h temu`;
}

export function Chat() {
  const { groupId = "" } = useParams();
  const loadOlder = useAppStore(s => s.loadOlder);
  const openChat = useAppStore((s) => s.openChat);
  const sendMessage = useAppStore((s) => s.sendMessage);
  const sendFile = useAppStore((s) => s.sendFile);
  const sendVoice = useAppStore((s) => s.sendVoice);
  const startCall = useAppStore((s) => s.startCall);
  const answerCall = useAppStore((s) => s.answerCall);
  const endCall = useAppStore((s) => s.endCall);
  const toggleMute = useAppStore((s) => s.toggleMute);
  const setNick = useAppStore((s) => s.setNick);
  const retryMessage = useAppStore((s) => s.retryMessage);
  const runtime = useAppStore((s) => s.chats[groupId]);
  const rtcSessions = useAppStore((s) => s.rtcSessions);
  const lanOnly = useAppStore(s => s.transport?.lanOnly ?? true);
  const relayStatus = useAppStore((s) => s.relayStatus);
  const [openError, setOpenError] = useState<string | null>(null);

  const [text, setText] = useState("");
  const [showParticipants, setShowParticipants] = useState(false);
  const [showLan, setShowLan] = useState(false);
  const [showGifPicker, setShowGifPicker] = useState(false);
  const [sending, setSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setOpenError(null);
    openChat(groupId).catch((err: unknown) => {
      setOpenError(err instanceof Error ? err.message : String(err));
    });
  }, [groupId, openChat]);

  const routes = relayStatus.filter((r) => !r.lanTopic || r.lanTopic === computeTopicId(groupId));
  const liveRelays = routes.filter((r) => r.subscribed).length;

  const sortedMessages = useMemo(() => {
    if (!runtime) return [];
    return [...runtime.messages].sort((a, b) => a.ts - b.ts);
  }, [runtime]);

  const lastMessageId = sortedMessages[sortedMessages.length - 1]?.id;
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [groupId, lastMessageId]);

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
      alert(
        `Plik "${file.name}" (${formatFileSize(file.size)}) jest za duży.\n` +
        `Limit to ${formatFileSize(FILE_DANGER_SIZE)} — publiczne relaye nie przeniosą więcej.`,
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    } else if (file.size > FILE_WARN_SIZE) {
      if (!confirm(
        `Plik "${file.name}" (${formatFileSize(file.size)}) jest spory.\n` +
        `Zostanie wysłany w kawałkach, to może chwilę potrwać. Kontynuować?`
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
        {openError ? (
          <span className="text-terminal-err">nie można otworzyć czatu: {openError}</span>
        ) : (
          "ladowanie czatu..."
        )}{" "}
        <Link to="/" className="underline">wroc</Link>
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
      // Błędy sieci nie lecą tu jako wyjątek — wiadomość zostaje w kolejce
      // ze statusem i jest ponawiana. Wyjątek = błąd lokalny (np. szyfrowania).
      await sendMessage(groupId, trimmed);
    } catch (err: unknown) {
      setText(trimmed);
      const msg = err instanceof Error ? err.message : String(err);
      alert("nie udało się wysłać: " + msg);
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
      return <RemoteGif key={gifUrl} url={gifUrl} lanOnly={lanOnly} />;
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
              · {chat.manifest.participants.length} osob
            </span>
          </div>
          <div className="text-[10px] text-terminal-dim font-mono truncate">
            {chat.groupId.slice(0, 32)}...
          </div>
          <div
            className={`text-[10px] ${liveRelays > 0 ? "text-terminal-dim" : "text-terminal-err"}`}
            title={routes
              .map((r) => `${r.subscribed ? "●" : "○"} ${r.url}${r.lastError ? " — " + r.lastError : ""}`)
              .join("\n")}
          >
            {liveRelays > 0
              ? `● połączono · ${liveRelays}/${routes.length} łączy`
              : "○ brak połączenia — wiadomości czekają w kolejce"}
          </div>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => setShowLan(v => !v)}>LAN</Button>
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
      {showLan && <LanPairing key={groupId} chat={runtime} />}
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
                  {p.slug !== chat.mySlug && lastSeenLabel(runtime.lastSeen[p.slug]) && (
                    <span className="block text-[9px] text-terminal-dim">
                      {lastSeenLabel(runtime.lastSeen[p.slug])}
                    </span>
                  )}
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
            ))}
          </ul>
          <div className="text-[10px] text-terminal-dim mt-2">
            slug jest immutable i kryptograficznie podpisany przez manifest. nick jest tylko
            twoim lokalnym przezwiskiem.
          </div>
        </div>
      )}

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-1">
        {runtime?.olderBefore && <Button onClick={() => loadOlder(groupId).catch(() => alert("Nie udało się odczytać starszych wiadomości."))}>
          Wczytaj starsze wiadomości
        </Button>}
        {sortedMessages.length === 0 && (
          <div className="text-center text-terminal-dim text-sm py-8">
            brak wiadomosci. ta konwersacja jest w pelni szyfrowana end-to-end.
          </div>
        )}
        {sortedMessages.map((m) => {
          const mine = m.fromSlug === chat.mySlug;
          let content: React.ReactNode;
          try {
            content = renderMessageContent(m, mine);
          } catch {
            content = <span className="text-terminal-err text-xs">[nie można wyświetlić]</span>;
          }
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
                  {mine && (
                    <>
                      {" "}
                      <DeliveryMark
                        m={m}
                        total={chat.manifest.participants.length - 1}
                        onRetry={() => retryMessage(groupId, m.id)}
                      />
                    </>
                  )}
                </div>
                <ErrorBoundary>{content}</ErrorBoundary>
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
        {showGifPicker && !lanOnly && (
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
          disabled={lanOnly}
          title={lanOnly ? "Wyszukiwanie GIF wymaga internetu" : "Wyszukaj w GIPHY"}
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
        <VoiceRecorder key={groupId} onRecorded={onVoiceRecorded} disabled={sending} />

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
