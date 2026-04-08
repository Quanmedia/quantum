import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAppStore, type ShardPayload } from "@/state/store";
import { Button } from "@/ui/components/Button";
import { QrScanner } from "@/ui/QrScanner";
import { parseShardFromText } from "@/crypto/shardUrl";
import { computeGroupId } from "@/crypto/manifest";

type Mode = "scan" | "paste";

export function ImportShard() {
  const navigate = useNavigate();
  const importShard = useAppStore((s) => s.importShard);

  const [mode, setMode] = useState<Mode>("scan");
  const [pasted, setPasted] = useState("");
  const [preview, setPreview] = useState<ShardPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function tryParse(text: string) {
    setError(null);
    const obj = parseShardFromText(text);
    if (!obj) {
      setError("nie wygląda na quantum-shard (oczekuję URL #s=… albo JSON)");
      setPreview(null);
      return;
    }
    setPreview(obj);
  }

  async function confirm() {
    if (!preview) return;
    setBusy(true);
    try {
      const groupId = await importShard(preview);
      navigate(`/chat/${groupId}`);
    } catch (e: any) {
      setError(e?.message ?? "import failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="p-4 max-w-2xl w-full mx-auto flex flex-col gap-4">
      <div className="flex gap-2">
        <Button
          variant={mode === "scan" ? "primary" : "default"}
          onClick={() => setMode("scan")}
          className="flex-1"
        >
          ⌖ skanuj qr
        </Button>
        <Button
          variant={mode === "paste" ? "primary" : "default"}
          onClick={() => setMode("paste")}
          className="flex-1"
        >
          ⎘ wklej tekst
        </Button>
      </div>

      {mode === "scan" && !preview && (
        <div className="panel p-4">
          <QrScanner
            onResult={(text) => {
              tryParse(text);
            }}
            onError={(e) => setError(e.message)}
          />
          <div className="text-xs text-terminal-dim mt-2 text-center">
            kamera wymaga https. jeśli nie działa, użyj wklejania tekstu.
          </div>
        </div>
      )}

      {mode === "paste" && !preview && (
        <div className="panel p-4 flex flex-col gap-2">
          <textarea
            className="input min-h-48 font-mono text-xs"
            placeholder='{"v":1,"kind":"quantum-shard",...}'
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
          />
          <Button variant="primary" onClick={() => tryParse(pasted)}>
            sparsuj
          </Button>
        </div>
      )}

      {error && (
        <div className="panel p-3 border-terminal-err text-terminal-err text-xs">{error}</div>
      )}

      {preview && (
        <div className="panel p-4 flex flex-col gap-3">
          <div className="text-terminal-accent uppercase tracking-wider">znaleziono skrawek</div>
          <div className="text-sm">
            <div>
              slot: <span className="text-terminal-accent">@{preview.mySlug}</span>
            </div>
            <div className="text-xs text-terminal-dim font-mono break-all">
              group: {computeGroupId(preview.manifest)}
            </div>
          </div>
          <div className="text-xs">
            <div className="uppercase tracking-wider text-terminal-dim mb-1">
              uczestnicy ({preview.manifest.participants.length})
            </div>
            <ul className="list-disc list-inside">
              {preview.manifest.participants.map((p) => (
                <li
                  key={p.slug}
                  className={p.slug === preview.mySlug ? "text-terminal-accent" : ""}
                >
                  @{p.slug}
                </li>
              ))}
            </ul>
          </div>
          <div className="text-xs text-terminal-dim">
            relaye: {preview.manifest.relays.join(", ")}
          </div>
          <div className="flex gap-2 justify-end">
            <Button onClick={() => setPreview(null)}>anuluj</Button>
            <Button variant="primary" onClick={confirm} disabled={busy}>
              {busy ? "..." : "dołącz →"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
