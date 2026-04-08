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
  const shardUrl = buildShardUrl(shard);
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
        <span className="text-[8px] uppercase tracking-wider whitespace-nowrap">
          quantum v1
        </span>
      </div>

      <div className="flex justify-center">
        {/* Wybór error correction wedle wielkości grupy:
            – małe grupy (≤6) ≈ 1500 znaków → M (15%) z dużym marginesem
            – duże grupy (≥7) → L (7%), bo M nie mieści payloadu
              (12 osób ≈ 2500 znaków, M kapuje ~2331 bajtów byte-mode)
            QrCode i tak ma auto-degrade jako safety net, ale lepiej trafiać
            od razu w prawidłowy poziom.
            340px ≈ 90mm fizycznie na A4 — maks jaki zmieści się w karcie
            (95mm szer.) z minimalnym marginesem. Dla 12-os. grupy z L
            correction (~150 modułów/bok) daje ~0.6mm/moduł, co skanery
            łykają bez problemu. */}
        <QrCode
          value={shardUrl}
          size={340}
          errorCorrection={total <= 6 ? "M" : "L"}
        />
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
