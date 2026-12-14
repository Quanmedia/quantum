import { useState } from "react";
import { type ChatRuntime, useAppStore } from "@/state/store";
import { computeTopicId } from "@/crypto/manifest";
import { Button } from "./Button";

export function LanPairing({ chat }: { chat: ChatRuntime }) {
  const transport = useAppStore(s => s.transport);
  const topic = computeTopicId(chat.chat.groupId);
  const status = useAppStore(s => s.relayStatus.find(r => r.lanTopic === topic));
  const link = transport?.lanLink(topic);
  const peers = chat.chat.manifest.participants;
  const [target, setTarget] = useState(peers.find(p => p.slug !== chat.chat.mySlug)?.slug ?? chat.chat.mySlug);
  const [incoming, setIncoming] = useState("");
  const [outgoing, setOutgoing] = useState(link?.code ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function pair(raw?: string) {
    if (!transport) return;
    setBusy(true);
    setError("");
    try {
      setOutgoing(await transport.pairLan(chat, target, raw));
      setIncoming("");
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }

  return <section className="panel m-2 p-3 text-xs flex flex-col gap-2 overflow-auto max-h-[45vh] shrink-0">
    <p>Połącz urządzenia z tą samą siecią Wi-Fi lub hotspotem. Na jednym utwórz zaproszenie.
      Przekaż je drugiemu, np. w pliku na pendrivie. Na pierwszym wczytaj odpowiedź.
      Po restarcie wymień nowe kody. Każdy kod zawiera dane połączenia dla wskazanej osoby.</p>
    {!link && <label>Odbiorca zaproszenia <select className="input" value={target} onChange={e => setTarget(e.target.value)}>
      {peers.map(p => <option key={p.slug} value={p.slug}>@{p.slug}{p.slug === chat.chat.mySlug ? " (moje drugie urządzenie)" : ""}</option>)}
    </select></label>}
    {!link && <Button disabled={busy} onClick={() => void pair()}>Utwórz zaproszenie LAN</Button>}
    {status?.connected ? <p>Połączono bezpośrednio z @{link?.target}.</p> : <>
      {link && outgoing && <label>Kod do przekazania
        <textarea readOnly aria-label="Kod do przekazania" className="input w-full" value={outgoing} onFocus={e => e.currentTarget.select()} />
      </label>}
      <label>Kod od rozmówcy <textarea aria-label="Kod od rozmówcy" className="input w-full" value={incoming}
        maxLength={48000} onChange={e => setIncoming(e.target.value)} /></label>
      <Button disabled={busy || !incoming.trim()} onClick={() => void pair(incoming.trim())}>Wczytaj kod LAN</Button>
    </>}
    {link && <Button disabled={busy} onClick={() => { link.close(); setOutgoing(""); setError(""); }}>Zakończ sesję LAN</Button>}
    {busy && <p>Przygotowywanie połączenia…</p>}
    {error && <p role="alert" className="text-terminal-err">{error}</p>}
  </section>;
}
