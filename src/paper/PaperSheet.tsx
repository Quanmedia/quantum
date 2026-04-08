import type { ShardPayload } from "@/state/store";
import { ShardCard } from "./ShardCard";

type Props = {
  shards: ShardPayload[];
};

const CARDS_PER_PAGE = 4;

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * Wielostronicowy layout A4. Zamiast ciskać wszystkie karty w jedną
 * ciasną siatkę i oddawać skanerom QR ledwo kilka px/moduł, dzielimy
 * na strony po 4 karty (2x2). Każda karta dostaje realną przestrzeń,
 * QR jest duży i czytelny. Dla max 6 uczestników wychodzą 2 strony.
 *
 * Każda `.paper-page` ma sztywne wymiary A4 i CSS print page-break-after,
 * więc drukowanie naturalnie rozkłada na wiele kartek. PDF export
 * iteruje po `.paper-page` elementach.
 */
export function PaperSheet({ shards }: Props) {
  const pages = chunk(shards, CARDS_PER_PAGE);
  const totalPages = pages.length;

  return (
    <div className="paper-sheet">
      {pages.map((pageShards, pageIdx) => (
        <div
          key={pageIdx}
          className="paper-page bg-white text-black mx-auto"
          style={{
            width: "210mm",
            height: "297mm",
            padding: "8mm",
            display: "flex",
            flexDirection: "column",
            boxSizing: "border-box",
            marginBottom: pageIdx < totalPages - 1 ? "8mm" : 0,
          }}
        >
          <div className="text-center mb-2">
            <div className="text-base font-bold uppercase tracking-widest leading-tight">
              ◆ quantum :: paper key ceremony
            </div>
            <div className="text-[9px] text-gray-700 leading-tight">
              rozetnij wzdłuż linii — każdy uczestnik bierze swój skrawek — zniszcz
              niewykorzystane sloty
              {totalPages > 1 && ` · strona ${pageIdx + 1}/${totalPages}`}
            </div>
          </div>

          <div
            className="grid gap-3"
            style={{
              gridTemplateColumns: "1fr 1fr",
            }}
          >
            {pageShards.map((s, i) => (
              <ShardCard
                key={s.mySlug}
                shard={s}
                index={pageIdx * CARDS_PER_PAGE + i}
                total={shards.length}
              />
            ))}
          </div>

          <div className="text-[8px] text-gray-700 mt-auto pt-2 text-center leading-tight">
            skrawek = pełny dostęp do konwersacji · trzymaj go bezpiecznie ·
            zagubiony skrawek = wykluczony uczestnik
          </div>
        </div>
      ))}
    </div>
  );
}
