import jsPDF from "jspdf";
import html2canvas from "html2canvas";

/** QR elements appear asynchronously, after compression and image decoding. */
export async function waitForPaperCodes(root: HTMLElement): Promise<void> {
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    const cards = Array.from(root.querySelectorAll("[data-paper-shard]"));
    if (cards.length && cards.every(card => {
      const qr = card.querySelector<HTMLImageElement>('img[alt="qr"]');
      return qr?.complete && qr.naturalWidth > 0;
    })) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error("Nie wszystkie kody QR są gotowe. Sprawdź podgląd kart i spróbuj ponownie.");
}

/**
 * Renderuje listę elementów DOM jako wielostronicowy PDF A4 portrait.
 * Każdy element = jedna strona PDF. Użyteczne dla paper-sheet z wieloma
 * kartkami (2x2 kart na stronę, multi-page dla dużych grup).
 */
export async function exportElementsToPdf(
  pages: HTMLElement[],
  filename: string,
): Promise<void> {
  if (pages.length === 0) return;

  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();

  // Najpierw poczekaj na WSZYSTKIE obrazki we wszystkich stronach naraz —
  // QR generują się równolegle, więc czekanie hurtowe nie spowalnia, a
  // gwarantuje że żadna strona nie trafi do html2canvas z pustym <img>.
  await Promise.all(pages.map((p) => waitForPaperCodes(p)));

  for (let i = 0; i < pages.length; i++) {
    const canvas = await html2canvas(pages[i], {
      // High scale so QR codes (and any text) stay crisp when the rasterised
      // image is embedded in the PDF.
      scale: 3,
      backgroundColor: "#ffffff",
      useCORS: true,
    });
    const imgData = canvas.toDataURL("image/png");
    const ratio = canvas.height / canvas.width;
    const w = pageW;
    const h = Math.min(pageH, w * ratio);
    if (i > 0) pdf.addPage();
    pdf.addImage(imgData, "PNG", 0, 0, w, h);
  }

  pdf.save(filename);
}

/** Legacy wrapper — pojedynczy element jako jednostronicowy PDF. */
export async function exportElementToPdf(
  element: HTMLElement,
  filename: string,
): Promise<void> {
  return exportElementsToPdf([element], filename);
}
