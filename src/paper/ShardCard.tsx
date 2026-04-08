import { useEffect, useState } from "react";
import { QrCode } from "@/ui/QrCode";
import { buildShardUrl } from "@/crypto/shardUrl";
import { computeGroupId } from "@/crypto/manifest";
import type { ShardPayload } from "@/state/store";

type Props = {
  shard: ShardPayload;
  index: number;
  total: number;
};

/**
 * Pojedyncze pole na kartce A4. Zawiera wszystko, czego potrzebuje uczestnik:
 *  - duży QR z URL-em do apki + zaszyfrowanym shardem w #fragment
 *  - tekstowy backup seeda (na wypadek uszkodzonego QR)
 *  - listę pozostałych slugów
 */
export function ShardCard({ shard, index, total }: Props) {
  // Encode shard as a URL pointing back to the deployed app with the
  // payload in the URL fragment. Scanning this with any QR reader
  // (including the native phone camera) opens the chat directly with the
  // user already imported into their slot. Fragment data never reaches
  // the static-file host.
  //
  // buildShardUrl jest async (deflate-raw przez CompressionStream), więc
  // musimy go odpalić w useEffect i poczekać. Dopóki URL się generuje,
  // zamiast QR rysujemy "..." placeholder. Generacja jest bardzo szybka
  // (~ms), użytkownik tego nie zobaczy.
  const [shardUrl, setShardUrl] = useState<string>("");
  useEffect(() => {
    let cancelled = false;
    buildShardUrl(shard)
      .then((url) => {
        if (!cancelled) setShardUrl(url);
      })
      .catch((err) => {
        // eslint-disable-next-line no-console
        console.error("[ShardCard] buildShardUrl failed:", err);
      });
    return () => {
      cancelled = true;
    };
  }, [shard]);

  const others = shard.manifest.participants
    .filter((p) => p.slug !== shard.mySlug)
    .map((p) => p.slug);
  const groupId = computeGroupId(shard.manifest);
  const shortGid = groupId.slice(0, 16) + "…";

  return (
    <div className="border border-dashed border-black p-2 break-inside-avoid flex flex-col gap-1 text-black bg-white">
      {/* Połączony header: meta po bokach, @slug w środku jako wizualny środek
          ciężkości. Wcześniejszy oddzielny `<div>@slug</div>` z border-t/b
          zżerał ~22px wysokości karty bez powodu — slug i tak był prawie
          jedyną dużą rzeczą na tym pasku. */}
      <div className="flex items-center justify-between gap-2 border-b border-black pb-1">
        <span className="text-[8px] uppercase tracking-wider whitespace-nowrap">
          slot {index + 1}/{total}
        </span>
        <span className="font-bold text-sm leading-none truncate">
          @{shard.mySlug}
        </span>
        <img
          src={`${import.meta.env.BASE_URL}watermark.png`}
          alt="quantum"
          className="shrink-0 select-none"
          style={{ height: 20, width: "auto", imageRendering: "pixelated" }}
          draggable={false}
        />
      </div>

      <div className="flex justify-center">
        {/* Wybór error correction wedle wielkości grupy:
            – małe grupy (≤6) → M (15%), z deflate'm i tak mieści się w mm
            – duże grupy (≥7) → L (7%), na wszelki wypadek
            QrCode ma auto-degrade jako safety net.
            Po wprowadzeniu kompresji deflate-raw URL spada z ~2500 do
            ~800-1000 znaków, więc QR ma już tylko ~93-117 modułów na bok
            zamiast ~161. Przy 320 CSS px ≈ 85mm fizycznie to ~3.4 px/moduł
            ekranowo / ~0.91mm/moduł na druku — solidnie nad progiem
            skanowalności. 320 (zamiast wcześniejszego 340) daje też
            ~22 px marginesu w content area karty (342 px szer.), co
            eliminuje ryzyko subpixel-overflow → cropowanie przez
            html2canvas. */}
        {shardUrl ? (
          <QrCode
            value={shardUrl}
            size={320}
            errorCorrection={total <= 6 ? "M" : "L"}
          />
        ) : (
          <div
            style={{
              width: 320,
              height: 320,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              border: "1px dashed #999",
              color: "#999",
              fontSize: 12,
            }}
          >
            generuję QR…
          </div>
        )}
      </div>

      <div className="text-[7px] font-mono break-all leading-tight">
        <div className="uppercase tracking-wider text-[6px] mb-0.5 font-sans">
          seed (backup)
        </div>
        {shard.mySeed}
      </div>

      <div className="text-[7px] leading-tight">
        <div className="uppercase tracking-wider text-[6px]">pozostali</div>
        {others.join(", ")}
      </div>

      <div className="text-[6px] text-gray-600 leading-tight">
        <div>group: {shortGid}</div>
        <div>relays: {shard.manifest.relays.length}</div>
      </div>

      <div className="text-[6px] text-center border-t border-black pt-0.5 mt-auto">
        ✂ — — — — — — — — — — ✂
      </div>
    </div>
  );
}
