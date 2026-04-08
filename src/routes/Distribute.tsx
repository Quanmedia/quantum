import { useEffect, useState } from "react";
import { Button } from "@/ui/components/Button";
import { QrCode } from "@/ui/QrCode";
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

export function Distribute() {
  const [shareUrl, setShareUrl] = useState<string>("");
  const [copied, setCopied] = useState<string | null>(null);
  const [exp, setExp] = useState<ExportState>({ kind: "idle" });

  useEffect(() => {
    // The canonical "install link" is wherever the app is being served
    // from, minus any in-app route. We want friends landing on the home
    // screen, not on the distribute tab.
    const base = import.meta.env.BASE_URL || "./";
    const url = new URL(base, location.href);
    setShareUrl(url.toString());
  }, []);

  async function copy(text: string, tag: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(tag);
      setTimeout(() => setCopied((c) => (c === tag ? null : c)), 1500);
    } catch {
      // fallback: manual selection prompt
      prompt("skopiuj ręcznie:", text);
    }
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

  async function shareNative() {
    if (!("share" in navigator)) {
      await copy(shareUrl, "share");
      return;
    }
    try {
      await (navigator as any).share({
        title: "Quantum Chat",
        text: "P2P szyfrowany czat z ceremonią papierowego klucza",
        url: shareUrl,
      });
    } catch {
      /* user cancelled */
    }
  }

  const isPwaCapable = shareUrl.startsWith("http");

  return (
    <div className="p-4 max-w-2xl w-full mx-auto flex flex-col gap-6">
      <section className="panel p-4 flex flex-col gap-3">
        <h2 className="text-terminal-accent uppercase tracking-wider">
          rozdaj quantuma
        </h2>
        <div className="text-xs text-terminal-dim leading-relaxed">
          repo jest na razie prywatne, więc aplikacja roznosi się sama —
          każda działająca kopia potrafi zrobić standalone HTML, który można
          wrzucić na pendrive, wysłać mailem, położyć na dowolnym serwerze,
          albo podać jako data-url. bez git-a, bez store-ów, bez zgody
          żadnej korporacji.
        </div>
      </section>

      <section className="panel p-4 flex flex-col gap-3">
        <h2 className="text-terminal-accent uppercase tracking-wider">
          self-replicate → single-file html
        </h2>
        <div className="text-xs text-terminal-dim leading-relaxed">
          pobiera aktualnie uruchomioną wersję aplikacji wraz z całym
          kodem, stylami i assetami, i składa w jeden samowystarczalny
          plik <code className="text-terminal-accent">quantum-chat.html</code>.
          otwórz dwuklikiem, wyślij komu chcesz — działa offline. jedyne
          ograniczenie: większość przeglądarek blokuje kamerę w{" "}
          <code className="text-terminal-accent">file://</code>, więc do
          pierwszego importu skrawka użyj wersji hostowanej albo docker-a,
          a potem już single-file wystarczy do rozmów.
        </div>
        <div className="flex flex-col gap-2">
          <Button
            variant="primary"
            onClick={exportSelf}
            disabled={exp.kind === "running"}
          >
            {exp.kind === "running"
              ? `${exp.progress.stage} (${exp.progress.done}/${exp.progress.total})`
              : "eksportuj tę aplikację jako .html"}
          </Button>
          {exp.kind === "done" && (
            <div className="text-xs text-terminal-accent">
              ✓ zapisane, {(exp.bytes / 1024).toFixed(1)} KiB. sprawdź
              folder Pobrane.
            </div>
          )}
          {exp.kind === "error" && (
            <div className="text-xs text-terminal-err">
              błąd eksportu: {exp.message}
            </div>
          )}
          <div className="text-[10px] text-terminal-dim">
            eksport działa best-effort przy dynamicznych importach; dla
            tej budowy quantum trzyma cały kod w jednym chunku, więc
            wynik powinien działać 1:1 z aktualnie uruchomioną wersją.
          </div>
        </div>
      </section>

      <section className="panel p-4 flex flex-col gap-3">
        <h2 className="text-terminal-accent uppercase tracking-wider">
          link do tej instancji
        </h2>
        <div className="text-xs text-terminal-dim">
          ktokolwiek to otworzy, dostanie działającą wersję hostowaną — ten
          sam kod, co ty teraz uruchamiasz. ale pamiętaj, że zależy to od
          serwera, z którego ciągnesz aplikację. jak chcesz pełnej
          autonomii — używaj single-file powyżej albo docker-a poniżej.
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {isPwaCapable && (
            <QrCode
              value={shareUrl}
              size={160}
              className="self-center sm:self-start"
            />
          )}
          <div className="flex-1 flex flex-col gap-2 min-w-0">
            <div className="input font-mono text-[11px] break-all select-all">
              {shareUrl || "…"}
            </div>
            <div className="flex gap-2 flex-wrap">
              <Button onClick={() => copy(shareUrl, "url")}>
                {copied === "url" ? "skopiowano ✓" : "kopiuj link"}
              </Button>
              <Button onClick={shareNative}>udostępnij…</Button>
            </div>
          </div>
        </div>
      </section>

      <section className="panel p-4 flex flex-col gap-3">
        <h2 className="text-terminal-accent uppercase tracking-wider">
          self-host przez docker
        </h2>
        <div className="text-xs text-terminal-dim">
          jeśli wolisz postawić u siebie — cały build jest w jednym obrazie
          opartym o <code className="text-terminal-accent">nginx:alpine</code>,
          multi-arch (amd64 + arm64). dla prywatnego repo podmień
          registry/tag na własny.
        </div>
        <pre className="input font-mono text-[11px] whitespace-pre-wrap select-all">
{`docker run --rm -p 8080:80 \\
  ghcr.io/quanmedia/quantum:rolling`}
        </pre>
        <div>
          <Button
            onClick={() =>
              copy(
                "docker run --rm -p 8080:80 ghcr.io/quanmedia/quantum:rolling",
                "docker",
              )
            }
          >
            {copied === "docker" ? "skopiowano ✓" : "kopiuj komendę"}
          </Button>
        </div>
      </section>

      <section className="panel p-4 flex flex-col gap-3">
        <h2 className="text-terminal-accent uppercase tracking-wider">
          build ze źródeł
        </h2>
        <div className="text-xs text-terminal-dim">
          repo na razie prywatne. jeśli masz dostęp, zbuduj wariant jaki
          chcesz. tak samo robi CI — bez żadnej magii.
        </div>
        <pre className="input font-mono text-[11px] whitespace-pre-wrap select-all">
{`git clone git@github.com:quanmedia/quantum.git
cd quantum
npm install
npm run build            # dist/ pod dowolny static host
npm run build:single     # dist/index.html — standalone
npm run build:relative   # dist/ z base=./ (docker, portable, ipfs)`}
        </pre>
      </section>

      <section className="panel p-4 flex flex-col gap-3">
        <h2 className="text-terminal-accent uppercase tracking-wider">
          jak rozdawać mądrze
        </h2>
        <ul className="text-xs text-terminal-dim list-disc pl-5 space-y-1">
          <li>
            wyeksportuj <code>quantum-chat.html</code> powyżej, policz
            sobie sha256 (<code>sha256sum quantum-chat.html</code>) i
            podaj skrót osobno tym, komu wysyłasz plik
          </li>
          <li>
            z odbiorcą sprawdź skrót out-of-band, zanim zaimportujecie
            wspólny skrawek — chroni przed cichą podmianą aplikacji po
            drodze
          </li>
          <li>
            na pierwsze uruchomienie wybierz wersję hostowaną / docker /
            portable (działa kamera do skanowania QR); dalsze rozmowy
            spokojnie w single-file
          </li>
          <li>
            nigdy nie wrzucaj swojego skrawka ani PDF-a z kluczami do tego
            samego kanału, którym rozdajesz aplikację — klucze żyją
            wyłącznie w fizycznym papierze
          </li>
        </ul>
      </section>
    </div>
  );
}
