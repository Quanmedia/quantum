import { useEffect, useState } from "react";
import { Button } from "@/ui/components/Button";
import {
  buildStandaloneHtml,
  downloadBlob,
  type SelfReplicateProgress,
} from "@/distribute/selfReplicate";

type ExportState =
  | { kind: "idle" }
  | { kind: "running"; progress: SelfReplicateProgress }
  | { kind: "done"; bytes: number }
  | { kind: "error"; message: string };

// Stash the beforeinstallprompt event so we can trigger it from a button.
let deferredPrompt: BeforeInstallPromptEvent | null = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e as BeforeInstallPromptEvent;
});

// Chrome/Edge specific — not in lib.dom.d.ts
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export function Distribute() {
  const [exp, setExp] = useState<ExportState>({ kind: "idle" });
  const [pwaAvailable, setPwaAvailable] = useState(deferredPrompt !== null);
  const [pwaInstalled, setPwaInstalled] = useState(false);

  useEffect(() => {
    // If beforeinstallprompt fires after mount, update state.
    function onPrompt(e: Event) {
      e.preventDefault();
      deferredPrompt = e as BeforeInstallPromptEvent;
      setPwaAvailable(true);
    }
    window.addEventListener("beforeinstallprompt", onPrompt);

    // Detect if already running as installed PWA.
    if (window.matchMedia("(display-mode: standalone)").matches) {
      setPwaInstalled(true);
    }

    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  async function installPwa() {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === "accepted") {
      setPwaInstalled(true);
      setPwaAvailable(false);
    }
    deferredPrompt = null;
  }

  async function exportSelf() {
    setExp({
      kind: "running",
      progress: { stage: "startuję", done: 0, total: 1 },
    });
    try {
      const blob = await buildStandaloneHtml({
        onProgress: (progress) => setExp({ kind: "running", progress }),
      });
      downloadBlob(blob, "quantum-chat.html");
      setExp({ kind: "done", bytes: blob.size });
    } catch (err: any) {
      console.error("[distribute] self-export failed:", err);
      setExp({
        kind: "error",
        message: err?.message ?? String(err),
      });
    }
  }

  return (
    <div className="p-4 max-w-2xl w-full mx-auto flex flex-col gap-6">
      {/* PWA install */}
      <section className="panel p-4 flex flex-col gap-3">
        <h2 className="text-terminal-accent uppercase tracking-wider">
          zainstaluj aplikację
        </h2>
        <div className="text-xs text-terminal-dim leading-relaxed">
          quantum działa jako PWA — możesz zainstalować go na pulpicie /
          ekranie głównym telefonu. działa offline po pierwszym
          załadowaniu, ma pełny dostęp do kamery (skanowanie QR) i
          wygląda jak natywna apka.
        </div>
        <div className="flex flex-col gap-2">
          {pwaInstalled ? (
            <div className="text-xs text-terminal-accent">
              ✓ aplikacja jest już zainstalowana
            </div>
          ) : pwaAvailable ? (
            <Button variant="primary" onClick={installPwa}>
              zainstaluj quantum
            </Button>
          ) : (
            <div className="text-xs text-terminal-dim">
              aby zainstalować, otwórz tę stronę w Chrome / Edge / Safari
              i wybierz „dodaj do ekranu głównego" z menu przeglądarki,
              albo poczekaj na monit instalacji.
            </div>
          )}
        </div>
      </section>

      {/* Single-file download */}
      <section className="panel p-4 flex flex-col gap-3">
        <h2 className="text-terminal-accent uppercase tracking-wider">
          single-file html
        </h2>
        <div className="text-xs text-terminal-dim leading-relaxed">
          samowystarczalny plik{" "}
          <code className="text-terminal-accent">quantum-chat.html</code> —
          cały kod, style i assety w jednym dokumencie. otwórz dwuklikiem,
          wyślij komu chcesz — działa offline. kamera nie działa z{" "}
          <code className="text-terminal-accent">file://</code> — do
          skanowania QR użyj wersji zainstalowanej (powyżej).
        </div>
        <div className="flex flex-col gap-2">
          <Button
            variant="primary"
            onClick={exportSelf}
            disabled={exp.kind === "running"}
          >
            {exp.kind === "running"
              ? `${exp.progress.stage} (${(exp.progress.done / 1024).toFixed(0)}/${(exp.progress.total / 1024).toFixed(0)} KiB)`
              : "pobierz quantum-chat.html"}
          </Button>
          {exp.kind === "done" && (
            <div className="text-xs text-terminal-accent">
              ✓ zapisane, {(exp.bytes / 1024).toFixed(1)} KiB. sprawdź
              folder Pobrane.
            </div>
          )}
          {exp.kind === "error" && (
            <div className="text-xs text-terminal-err">
              błąd: {exp.message}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
