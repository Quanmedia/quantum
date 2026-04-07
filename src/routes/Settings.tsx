import { useState } from "react";
import { useAppStore } from "@/state/store";
import { Button } from "@/ui/components/Button";
import { clearAll } from "@/storage/db";
import { DEFAULT_RELAYS } from "@/transport/relays";

export function Settings() {
  const globalRelays = useAppStore((s) => s.globalRelays);
  const setGlobalRelays = useAppStore((s) => s.setGlobalRelays);
  const init = useAppStore((s) => s.init);

  const [relaysText, setRelaysText] = useState(globalRelays.join("\n"));
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const relays = relaysText
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await setGlobalRelays(relays);
    } finally {
      setBusy(false);
    }
  }

  async function reset() {
    setRelaysText(DEFAULT_RELAYS.join("\n"));
    await setGlobalRelays(DEFAULT_RELAYS);
  }

  async function wipe() {
    if (
      !confirm(
        "to skasuje wszystkie czaty, wiadomości i seedy z tego urządzenia. nie da się tego cofnąć. kontynuować?",
      )
    )
      return;
    if (!confirm("na pewno?")) return;
    await clearAll();
    await init();
    location.reload();
  }

  return (
    <div className="p-4 max-w-2xl w-full mx-auto flex flex-col gap-6">
      <section className="panel p-4 flex flex-col gap-3">
        <h2 className="text-terminal-accent uppercase tracking-wider">globalne relaye nostr</h2>
        <div className="text-xs text-terminal-dim">
          jeden adres na linię. te relaye są używane jako fallback dla wszystkich grup oraz
          jako dodatek do tych zapisanych w manifeście. możesz wskazać własny self-hosted relay.
        </div>
        <textarea
          className="input min-h-40 font-mono text-xs"
          value={relaysText}
          onChange={(e) => setRelaysText(e.target.value)}
        />
        <div className="flex gap-2">
          <Button variant="primary" onClick={save} disabled={busy}>
            {busy ? "..." : "zapisz"}
          </Button>
          <Button onClick={reset}>przywróć domyślne</Button>
        </div>
      </section>

      <section className="panel p-4 flex flex-col gap-3 border-terminal-err">
        <h2 className="text-terminal-err uppercase tracking-wider">strefa zniszczenia</h2>
        <div className="text-xs text-terminal-dim">
          skasowanie usunie wszystkie czaty, seedy i historie wiadomości z tego urządzenia.
          jeśli zgubisz papierowy skrawek, nie da się tego odzyskać.
        </div>
        <Button variant="danger" onClick={wipe}>
          usuń wszystko
        </Button>
      </section>

      <section className="text-xs text-terminal-dim text-center">
        quantum chat · v0.1 · zero serwerów · zero kont · zero zaufania
      </section>
    </div>
  );
}
