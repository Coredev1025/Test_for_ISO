import QRCode from "qrcode";
import axios from "@/app/utils/axiosConfig";
import { showFetchErrorToast, showSuccessToast } from "@/lib/toast-utils";

export interface FormOrDocument {
  id: string;
  name: string;
  url: string;
  type: "form" | "document";
}

export interface Business {
  defaultLogo?: string;
  squareLogo?: string;
  wideLogo?: string;
}

export interface Board {
  id: string;
  name: string;
  label?: string;
}

export function normalizeUrlForQr(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  try {
    if (/^https?:\/\//i.test(t)) {
      new URL(t);
      return t;
    }
    const withScheme = `https://${t}`;
    new URL(withScheme);
    return withScheme;
  } catch {
    return null;
  }
}

export async function overlayLogoOnQR(canvas: HTMLCanvasElement, logoUrl: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      reject(new Error("Canvas context not available"));
      return;
    }

    const logoImage = new window.Image();
    logoImage.crossOrigin = "anonymous";
    logoImage.onload = () => {
      try {
        const logoSize = Math.min(canvas.width, canvas.height) * 0.15;
        const logoX = (canvas.width - logoSize) / 2;
        const logoY = (canvas.height - logoSize) / 2;
        const padding = logoSize * 0.2;
        const bgSize = logoSize + padding * 2;
        const bgX = logoX - padding;
        const bgY = logoY - padding;
        const borderRadius = padding * 0.5;

        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.moveTo(bgX + borderRadius, bgY);
        ctx.lineTo(bgX + bgSize - borderRadius, bgY);
        ctx.quadraticCurveTo(bgX + bgSize, bgY, bgX + bgSize, bgY + borderRadius);
        ctx.lineTo(bgX + bgSize, bgY + bgSize - borderRadius);
        ctx.quadraticCurveTo(bgX + bgSize, bgY + bgSize, bgX + bgSize - borderRadius, bgY + bgSize);
        ctx.lineTo(bgX + borderRadius, bgY + bgSize);
        ctx.quadraticCurveTo(bgX, bgY + bgSize, bgX, bgY + bgSize - borderRadius);
        ctx.lineTo(bgX, bgY + borderRadius);
        ctx.quadraticCurveTo(bgX, bgY, bgX + borderRadius, bgY);
        ctx.closePath();
        ctx.fill();

        ctx.save();
        ctx.beginPath();
        ctx.arc(logoX + logoSize / 2, logoY + logoSize / 2, logoSize / 2, 0, 2 * Math.PI);
        ctx.clip();
        ctx.drawImage(logoImage, logoX, logoY, logoSize, logoSize);
        ctx.restore();

        resolve();
      } catch (error) {
        console.error("Error drawing logo:", error);
        resolve();
      }
    };

    logoImage.onerror = () => {
      console.warn("Failed to load logo, using QR code without logo");
      resolve();
    };

    logoImage.onabort = () => {
      console.warn("Logo loading aborted, using QR code without logo");
      resolve();
    };

    logoImage.src = logoUrl;
  });
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Failed to create blob from canvas"));
    }, "image/png");
  });
}

function triggerQrPngDownload(canvas: HTMLCanvasElement, selectedId: string, customUrlSelectionId: string): void {
  const link = document.createElement("a");
  link.download = `qr-code-${!selectedId || selectedId === customUrlSelectionId ? "custom-link" : selectedId}.png`;
  link.href = canvas.toDataURL("image/png");
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function openQrImageInNewTab(canvas: HTMLCanvasElement): void {
  const dataUrl = canvas.toDataURL("image/png");
  const newWindow = window.open();
  if (newWindow) {
    newWindow.document.write(`<img src="${dataUrl}" alt="QR Code">`);
    showSuccessToast("QR code opened in a new tab");
  }
}

function isTaintedOrSecurityError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.message.includes("tainted") ||
    error.message.includes("security") ||
    error.message.includes("CORS")
  );
}

export async function copyQrCodeToClipboard(
  canvas: HTMLCanvasElement | null,
  qrCodeGenerated: boolean,
  selectedId: string,
  customUrlSelectionId: string
): Promise<void> {
  if (!canvas || !qrCodeGenerated) return;

  if (!navigator.clipboard || !window.ClipboardItem) {
    showFetchErrorToast(
      "Clipboard",
      "Your browser doesn't support copying images to clipboard. Try downloading instead."
    );
    return;
  }

  try {
    const tempCanvas = document.createElement("canvas");
    const tempCtx = tempCanvas.getContext("2d");
    if (!tempCtx) {
      throw new Error("Failed to get canvas context");
    }
    tempCanvas.width = canvas.width;
    tempCanvas.height = canvas.height;
    tempCtx.drawImage(canvas, 0, 0);

    const blob = await canvasToPngBlob(tempCanvas);
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    showSuccessToast("QR code copied to clipboard successfully!");
  } catch (error) {
    console.error("Error copying QR code to clipboard:", error);

    if (isTaintedOrSecurityError(error)) {
      showFetchErrorToast(
        "QR code",
        "Cannot copy QR code with logo due to security restrictions. Try regenerating without logo or downloading instead."
      );
      return;
    }

    try {
      triggerQrPngDownload(canvas, selectedId, customUrlSelectionId);
      showSuccessToast("QR code downloaded (clipboard not available)");
    } catch (fallbackError) {
      console.error("Fallback also failed:", fallbackError);
      try {
        openQrImageInNewTab(canvas);
      } catch (secondFallbackError) {
        console.error("Second fallback also failed:", secondFallbackError);
        showFetchErrorToast(
          "QR code",
          "Unable to export QR code. Please try taking a screenshot or regenerating without logo."
        );
      }
    }
  }
}

export function createFormDocumentRowFilter(items: FormOrDocument[], customUrlSelectionId: string) {
  return (value: string, search: string): number => {
    if (String(value) === customUrlSelectionId) {
      return 1;
    }
    const q = search.trim().toLowerCase();
    if (!q) return 1;
    const row = items.find((i) => String(i.id) === value);
    if (!row) return 0;
    const haystack = [row.name, String(row.id), row.url, row.type]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(q) ? 1 : 0;
  };
}

export async function renderQrToCanvas(
  canvas: HTMLCanvasElement,
  targetUrl: string,
  drawLogo: boolean,
  logoUrl: string | null
): Promise<void> {
  canvas.width = 400;
  canvas.height = 400;
  await QRCode.toCanvas(canvas, targetUrl, {
    errorCorrectionLevel: "H",
    margin: 3,
    color: {
      dark: "#000000",
      light: "#ffffff",
    },
    width: 400,
  });
  if (drawLogo && logoUrl) {
    await overlayLogoOnQR(canvas, logoUrl);
  }
}

export async function fetchQrGeneratorBundle(
  workspaceId: string,
  boardId: string,
  backendUrl: string
): Promise<{ boardData: Board; businessData: Business; items: FormOrDocument[] }> {
  const [boardsResponse, businessResponse, viewsResponse] = await Promise.all([
    axios.get(`${backendUrl}/api/workspaces/boards?workspaceId=${workspaceId}`),
    axios.get(`${backendUrl}/api/business/profile`, { params: { workspaceId } }),
    axios.get(`${backendUrl}/api/boards/views-for-qr?workspaceId=${workspaceId}&boardId=${boardId}`),
  ]);

  const boardData: Board = boardsResponse.data.board.find((b: { id: string }) => b.id == boardId);
  const viewsData = viewsResponse.data.views || [];
  const mapped: FormOrDocument[] = viewsData.map(
    (v: { id: string; name: string; url: string; type: "form" | "document" }) => ({
      id: v.id,
      name: v.name,
      url: v.url,
      type: v.type,
    })
  );
  return { boardData, businessData: businessResponse.data, items: mapped };
}
