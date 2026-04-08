import jsPDF from "jspdf";
import html2canvas from "html2canvas";

/**
 * Czeka aż wszystkie <img> w drzewie root będą faktycznie gotowe do
 * narysowania na canvasie. html2canvas po cichu zostawia broken-image
 * placeholdery dla obrazków, które jeszcze się nie załadowały — a nasze
 * QR generują się asynchronicznie przez useEffect w QrCode i przy kilku
 * sztukach na mobile potrafią nie zdążyć przed capture.
 *
 * Strategia:
 *  1) Dla każdego <img> czekaj aż src będzie ustawiony i nie pusty
 *     (krótki polling co 50ms — dataUrl jest setowany przez React state).
 *  2) Potem czekaj na load (lub od razu rezolwuj jeśli już complete).
 *  3) Twardy timeout, żeby pad jednego obrazka nie zawiesił całego eksportu.
 */
async function waitForImages(root: HTMLElement, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  const imgs = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    imgs.map(async (img) => {
      // 1) poczekaj aż React zacommituje data URL do elementu
      while (!img.src || img.src === "" || img.src === window.location.href) {
        if (Date.now() - start > timeoutMs) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      // 2) jeśli już zdekodowany — gotowe
      if (img.complete && img.naturalWidth > 0) return;
      // 3) czekaj na load/error z timeoutem
      await new Promise<void>((resolve) => {
        const done = () => {
          img.removeEventListener("load", done);
          img.removeEventListener("error", done);
          resolve();
        };
        img.addEventListener("load", done);
        img.addEventListener("error", done);
        const remaining = Math.max(0, timeoutMs - (Date.now() - start));
        setTimeout(done, remaining);
      });
    }),
  );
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
  await Promise.all(pages.map((p) => waitForImages(p)));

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
