import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAppStore, type GenerationResult } from "@/state/store";
import { Button } from "@/ui/components/Button";
import { PaperSheet } from "@/paper/PaperSheet";
import { exportElementsToPdf, waitForPaperCodes } from "@/paper/pdfExport";
import { validateSlug } from "@/crypto/manifest";
import { CORE_RELAYS } from "@/transport/relays";
import { randomSlugs } from "@/data/slugPool";

type Step = 1 | 2 | 3 | 4;

export function NewChat() {
  const navigate = useNavigate();
  const createGroup = useAppStore((s) => s.createGroup);
  const importShard = useAppStore((s) => s.importShard);

  const [step, setStep] = useState<Step>(1);
  const [count, setCount] = useState(2);
  const [slugs, setSlugs] = useState<string[]>(() => randomSlugs(2));
  const [relaysText, setRelaysText] = useState(CORE_RELAYS.join("\n"));
  const [gen, setGen] = useState<GenerationResult | null>(null);
  const [chosenSlug, setChosenSlug] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);

  function updateCount(n: number) {
    const clamped = Math.max(2, Math.min(8, n));
    setCount(clamped);
    const next = [...slugs];
    if (clamped > next.length) {
      // dolosuj brakujące, omijając już użyte
      const extras = randomSlugs(clamped - next.length, next);
      next.push(...extras);
    } else {
      while (next.length > clamped) next.pop();
    }
    setSlugs(next);
  }

  function rerollSlugs() {
    setSlugs(randomSlugs(count));
  }

  function rerollSlot(i: number) {
    // Wyklucz wszystkie pozostałe sloty, żeby nie dostać duplikatu.
    const others = slugs.filter((_, j) => j !== i);
    const [picked] = randomSlugs(1, others);
    const next = [...slugs];
    next[i] = picked;
    setSlugs(next);
  }

  function setSlug(i: number, value: string) {
    const next = [...slugs];
    next[i] = value.toLowerCase().replace(/[^a-z0-9_-]/g, "");
    setSlugs(next);
  }

  function generate() {
    const allValid = slugs.every(validateSlug);
    if (!allValid) {
      alert("każdy slug musi pasować do [a-z0-9_-]{2,32}");
      return;
    }
    if (new Set(slugs).size !== slugs.length) {
      alert("sluggi muszą być unikalne");
      return;
    }
    const relays = relaysText
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (relays.length === 0) {
      alert("podaj minimum jeden relay");
      return;
    }
    const result = createGroup(slugs, relays);
    setGen(result);
    setStep(3);
  }

  async function outputPaper(format: "pdf" | "print") {
    if (!sheetRef.current) return;
    setBusy(true);
    try {
      // Każda `.paper-page` to osobna kartka A4 → osobna strona w PDF.
      const pages = Array.from(
        sheetRef.current.querySelectorAll<HTMLElement>(".paper-page"),
      );
      if (format === "print") {
        await waitForPaperCodes(sheetRef.current);
        window.print();
        return;
      }
      await exportElementsToPdf(pages, `quantum-${gen!.groupId.slice(0, 8)}.pdf`);
    } catch (error) {
      alert(error instanceof Error ? error.message : "Nie udało się przygotować kartek.");
    } finally {
      setBusy(false);
    }
  }

  async function joinAsSlot() {
    if (!gen || !chosenSlug) return;
    setBusy(true);
    try {
      const shard = gen.shards.find((s) => s.mySlug === chosenSlug)!;
      const groupId = await importShard(shard);
      navigate(`/chat/${groupId}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="p-4 max-w-3xl w-full mx-auto flex flex-col gap-4">
      <div className="text-xs uppercase tracking-wider text-terminal-dim no-print">
        krok {step}/4
      </div>

      {step === 1 && (
        <div className="panel p-6 flex flex-col gap-4 no-print">
          <h2 className="text-terminal-accent uppercase tracking-wider">ile osób w grupie?</h2>
          <div className="flex items-center justify-center gap-4">
            <button
              type="button"
              onClick={() => updateCount(count - 1)}
              disabled={count <= 2}
              className="btn text-2xl w-14 h-14 disabled:opacity-30"
              aria-label="mniej"
            >
              −
            </button>
            <div
              className="text-terminal-accent text-5xl font-mono tabular-nums w-16 text-center"
              aria-live="polite"
            >
              {count}
            </div>
            <button
              type="button"
              onClick={() => updateCount(count + 1)}
              disabled={count >= 8}
              className="btn text-2xl w-14 h-14 disabled:opacity-30"
              aria-label="więcej"
            >
              +
            </button>
          </div>
          <div className="text-xs text-terminal-dim text-center">
            2 = czat dwuosobowy. max 8 (limit rozmiaru QR).
          </div>
          <div className="flex justify-end">
            <Button variant="primary" onClick={() => setStep(2)}>
              dalej →
            </Button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="panel p-6 flex flex-col gap-4 no-print">
          <h2 className="text-terminal-accent uppercase tracking-wider">sluggi uczestników</h2>
          <div className="text-xs text-terminal-dim">
            slug jest publicznym identyfikatorem w grupie i jest kryptograficznie powiązany z
            kluczami przez immutable manifest grupy. nie da się go podszyć.
          </div>
          <div className="grid grid-cols-2 gap-2">
            {slugs.map((s, i) => (
              <div key={i} className="flex flex-col">
                <span className="block text-xs uppercase tracking-wider text-terminal-dim mb-1">
                  slot {i + 1}
                </span>
                <div className="flex gap-1">
                  <input
                    className="input flex-1 min-w-0"
                    value={s}
                    onChange={(e) => setSlug(i, e.target.value)}
                    placeholder="kapibara"
                    maxLength={32}
                  />
                  <button
                    type="button"
                    onClick={() => rerollSlot(i)}
                    title="wylosuj inny slug dla tego slotu"
                    className="btn px-2 py-0 shrink-0"
                  >
                    ↻
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="flex justify-end">
            <Button onClick={rerollSlugs} className="text-xs">
              ↻ wylosuj wszystkie
            </Button>
          </div>

          <div>
            <div className="text-xs uppercase tracking-wider text-terminal-dim mb-1">
              relaye nostr (jeden na linię)
            </div>
            <textarea
              className="input min-h-32 w-full"
              value={relaysText}
              onChange={(e) => setRelaysText(e.target.value)}
            />
          </div>

          <div className="flex justify-between">
            <Button onClick={() => setStep(1)}>← wstecz</Button>
            <Button variant="primary" onClick={generate}>
              generuj klucze →
            </Button>
          </div>
        </div>
      )}

      {step === 3 && gen && (
        <div className="flex flex-col gap-4">
          <div className="panel p-4 border-terminal-warn no-print">
            <div className="text-terminal-warn uppercase tracking-wider text-sm">
              ⚠ klucze istnieją tylko w pamięci tej karty
            </div>
            <div className="text-xs text-terminal-dim mt-1">
              wydrukuj kartkę albo eksportuj do PDF zanim zamkniesz tę zakładkę.
              po opuszczeniu kroku 4 jedynie twój slot zostanie zapisany — pozostałe seedy
              znikną na zawsze.
            </div>
          </div>

          <div className="flex gap-2 no-print">
            <Button disabled={busy} onClick={() => outputPaper("print")}>⎙ drukuj</Button>
            <Button onClick={() => outputPaper("pdf")} disabled={busy}>
              {busy ? "..." : "↓ eksport PDF"}
            </Button>
            <div className="flex-1" />
            <Button variant="primary" onClick={() => setStep(4)}>
              dalej →
            </Button>
          </div>

          <div ref={sheetRef}>
            <PaperSheet shards={gen.shards} />
          </div>
        </div>
      )}

      {step === 4 && gen && (
        <div className="panel p-6 flex flex-col gap-4 no-print">
          <h2 className="text-terminal-accent uppercase tracking-wider">który slot jest twój?</h2>
          <div className="text-xs text-terminal-dim">
            zachowamy lokalnie tylko ten jeden seed. pozostałe są na wydrukowanej kartce —
            rozdaj je fizycznie pozostałym uczestnikom.
          </div>
          <div className="grid grid-cols-2 gap-2">
            {gen.shards.map((s) => (
              <button
                key={s.mySlug}
                onClick={() => setChosenSlug(s.mySlug)}
                className={`btn ${chosenSlug === s.mySlug ? "btn-primary" : ""}`}
              >
                @{s.mySlug}
              </button>
            ))}
          </div>
          <div className="flex justify-between">
            <Button onClick={() => setStep(3)}>← wstecz</Button>
            <Button variant="primary" disabled={!chosenSlug || busy} onClick={joinAsSlot}>
              {busy ? "..." : "wejdź do czatu →"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
