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
    <div className="border border-dashed border-black p-3 break-inside-avoid flex flex-col gap-2 text-black bg-white">
      <div className="flex items-center justify-between text-[10px] uppercase tracking-wider">
        <span>
          slot {index + 1}/{total}
        </span>
        <span>quantum v1</span>
      </div>

      <div className="text-center font-bold text-base border-t border-b border-black py-1">
        @{shard.mySlug}
      </div>

      <div className="flex justify-center">
        {/* M = 15% recovery; niższe niż Q ale mniej modułów = większe
            piksele w tym samym rozmiarze, lepsze skanowanie.
            300px w 2x2 gridzie A4 (~95mm szer. karty) daje ~3.5-4 px/moduł
            nawet dla 12-osobowej grupy. */}
        <QrCode value={shardUrl} size={300} errorCorrection="M" />
      </div>

      <div className="text-[8px] font-mono break-all leading-tight">
        <div className="uppercase tracking-wider text-[7px] mb-0.5">seed (backup)</div>
        {shard.mySeed}
      </div>

      <div className="text-[8px]">
        <div className="uppercase tracking-wider text-[7px]">pozostali</div>
        {others.join(", ")}
      </div>

      <div className="text-[7px] text-gray-600">
        <div>group: {shortGid}</div>
        <div>relays: {shard.manifest.relays.length}</div>
      </div>

      <div className="text-[7px] text-center border-t border-black pt-1 mt-auto">
        ✂ — — — — — — — — — — ✂
      </div>
    </div>
  );
}
