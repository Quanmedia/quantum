import type { ShardPayload } from "@/state/store";
import { ShardCard } from "./ShardCard";

type Props = {
  shards: ShardPayload[];
};

/**
 * Layout A4 z N polami w siatce. Klasa `paper-sheet` jest jedyną częścią
 * widoczną przy drukowaniu (patrz @media print w styles/index.css).
 */
export function PaperSheet({ shards }: Props) {
  const n = shards.length;
  const cols = n <= 2 ? 1 : n <= 6 ? 2 : 3;

  return (
    <div
      className="paper-sheet bg-white text-black p-4 mx-auto"
      style={{
        width: "210mm",
        minHeight: "297mm",
      }}
    >
      <div className="text-center mb-3">
        <div className="text-lg font-bold uppercase tracking-widest">
          ▣ quantum :: paper key ceremony
        </div>
        <div className="text-[10px] text-gray-700">
          rozetnij wzdłuż linii — każdy uczestnik bierze swój skrawek — zniszcz
          niewykorzystane sloty
        </div>
      </div>

      <div
        className="grid gap-3"
        style={{
          gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        }}
      >
        {shards.map((s, i) => (
          <ShardCard key={s.mySlug} shard={s} index={i} total={n} />
        ))}
      </div>

      <div className="text-[9px] text-gray-700 mt-4 text-center">
        skrawek = pełny dostęp do konwersacji · trzymaj go bezpiecznie ·
        zagubiony skrawek = wykluczony uczestnik
      </div>
    </div>
  );
}
