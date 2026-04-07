import jsPDF from "jspdf";
import html2canvas from "html2canvas";

/** Renderuje element DOM jako PDF A4 portrait. */
export async function exportElementToPdf(element: HTMLElement, filename: string): Promise<void> {
  const canvas = await html2canvas(element, {
    // High scale so QR codes (and any text) stay crisp when the rasterised
    // image is embedded in the PDF. 3 is a good balance between sharpness
    // and PDF size for an A4 page with a few QR codes.
    scale: 3,
    backgroundColor: "#ffffff",
    useCORS: true,
  });
  const imgData = canvas.toDataURL("image/png");
  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  // skalowanie do szerokości strony
  const ratio = canvas.height / canvas.width;
  const w = pageW;
  const h = Math.min(pageH, w * ratio);
  pdf.addImage(imgData, "PNG", 0, 0, w, h);
  pdf.save(filename);
}
