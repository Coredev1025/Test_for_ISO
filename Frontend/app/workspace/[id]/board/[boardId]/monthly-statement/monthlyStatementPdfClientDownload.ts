import { showSuccessToast, showInfoToast } from "@/lib/toast-utils";

/** Browser download via blob; falls back to opening URL in a new tab. */
export async function downloadMonthlyStatementPdfFromUrl(
  fileUrl: string,
  filename: string,
  action: "generate" | "export",
): Promise<void> {
  try {
    const pdfResponse = await fetch(fileUrl);
    const pdfBlob = await pdfResponse.blob();
    const pdfObjectUrl = URL.createObjectURL(pdfBlob);
    const link = document.createElement("a");
    link.href = pdfObjectUrl;
    link.download = filename;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();

    setTimeout(() => {
      document.body.removeChild(link);
      URL.revokeObjectURL(pdfObjectUrl);
    }, 100);

    showSuccessToast(
      action === "generate" ? "Monthly statement PDF downloaded successfully" : "PDF exported successfully",
    );
  } catch (downloadErr: unknown) {
    console.error("Error downloading PDF:", downloadErr);

    window.open(fileUrl, "_blank");
    showInfoToast("PDF opened in new tab", {
      description: "Download failed, opened PDF in new tab instead.",
    });
  }
}
