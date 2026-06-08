"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ArrowLeft, QrCode } from "lucide-react";
import { QrGeneratorOutputCard, QrGeneratorSourceCard } from "./qr-generator-cards";
import { usePathname, useRouter } from "next/navigation";
import { Header } from "@/components/ui/header";
import { useState, useEffect, useRef, useMemo } from "react";
import { useAppContext } from "@/app/context/index";
import Spinner from "@/components/ui/spin";
import { showFetchErrorToast } from "@/lib/toast-utils";
import {
  normalizeUrlForQr,
  copyQrCodeToClipboard as runCopyQrToClipboard,
  createFormDocumentRowFilter,
  fetchQrGeneratorBundle,
  renderQrToCanvas,
  type Board,
  type FormOrDocument,
  type Business,
} from "./qr-generator-utils";

const qrFetchCache = new Map<string, Promise<any>>();

/** Combobox value: encode the QR from the custom URL field (not a board view id). */
const CUSTOM_URL_SELECTION_ID = "__qr_custom_url__";

export default function QRGeneratorPage() {
  const router = useRouter();
  const pathname = usePathname();
  const id = pathname.split('/')[2];
  const boardId = pathname.split('/')[4];
  const [board, setBoard] = useState<Board>();
  const [items, setItems] = useState<FormOrDocument[]>([]);
  const [business, setBusiness] = useState<Business>();
  const [selectedId, setSelectedId] = useState<string>('');
  const [customUrl, setCustomUrl] = useState('');
  const [lastGeneratedUrl, setLastGeneratedUrl] = useState('');
  const [comboOpen, setComboOpen] = useState(false);
  const [qrCodeGenerated, setQrCodeGenerated] = useState<boolean>(false);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [drawLogo, setDrawLogo] = useState<boolean>(false);
  const { workspaces, user, setCurrentWorkspaceId } = useAppContext();
  const workspace = workspaces.find(w => w.id.toString() === id);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    setQrCodeGenerated(false);
    setLastGeneratedUrl('');
  }, [selectedId]);

  useEffect(() => {
    if (id) {
      setCurrentWorkspaceId(id);
    }
    return () => {
      setCurrentWorkspaceId(null);
    };
  }, [id, setCurrentWorkspaceId]);

  useEffect(() => {
    if (!id || !boardId) return;

    const cacheKey = `${id}-${boardId}`;
    if (!qrFetchCache.has(cacheKey)) {
      const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL ?? "";
      qrFetchCache.set(cacheKey, fetchQrGeneratorBundle(id, boardId, backendUrl));
    }

    let cancelled = false;
    setLoading(true);
    qrFetchCache.get(cacheKey)!
      .then((data) => {
        if (!cancelled && data) {
          setBoard(data.boardData);
          setBusiness(data.businessData);
          setItems(data.items.sort((a: { name: string }, b: { name: string }) => (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" })));
        }
      })
      .catch((error: any) => {
        if (!cancelled) {
          console.error("Error fetching data:", error);
          showFetchErrorToast("data", error.response?.data?.message || "Failed to load data");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
        qrFetchCache.delete(cacheKey);
      });

    return () => { cancelled = true; };
  }, [id, boardId]);

  const resolveUrlToEncode = (): string | null => {
    if (selectedId === CUSTOM_URL_SELECTION_ID) {
      return normalizeUrlForQr(customUrl);
    }
    if (selectedId) {
      const item = items.find((f) => String(f.id) === String(selectedId));
      return item?.url ?? null;
    }
    return null;
  };

  const generateQRCode = async () => {
    const targetUrl = resolveUrlToEncode();
    if (!targetUrl) {
      if (!selectedId) {
        showFetchErrorToast("QR code", "Select a form, document, or Custom URL from the list.");
      } else if (selectedId === CUSTOM_URL_SELECTION_ID) {
        showFetchErrorToast("QR code", "Enter a valid link (e.g. https://example.com).");
      } else {
        showFetchErrorToast("QR code", "Selected item has no URL.");
      }
      return;
    }

    try {
      setGenerating(true);
      const canvas = canvasRef.current;
      if (!canvas) {
        throw new Error("Canvas not available");
      }
      const logoUrl =
        drawLogo && (business?.squareLogo || business?.defaultLogo)
          ? `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/business/qr-logo?workspaceId=${id}`
          : null;
      await renderQrToCanvas(canvas, targetUrl, drawLogo, logoUrl);
      setLastGeneratedUrl(targetUrl);
      setQrCodeGenerated(true);
    } catch (error: unknown) {
      console.error("Error generating QR code:", error);
      const message = error instanceof Error ? error.message : "Failed to generate QR code";
      showFetchErrorToast("QR code", message);
    } finally {
      setGenerating(false);
    }
  };

  const copyQRCodeToClipboard = () =>
    void runCopyQrToClipboard(canvasRef.current, qrCodeGenerated, selectedId, CUSTOM_URL_SELECTION_ID);

  const downloadQRCode = () => {
    const canvas = canvasRef.current;
    if (!canvas || !qrCodeGenerated) return;

    try {
      const link = document.createElement('a');
      link.download = `qr-code-${!selectedId || selectedId === CUSTOM_URL_SELECTION_ID ? "custom-link" : selectedId}.png`;
      link.href = canvas.toDataURL('image/png');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (error) {
      console.error("Error downloading QR code:", error);

      // Check if it's a tainted canvas error
      if (error instanceof Error && error.message.includes('tainted')) {
        showFetchErrorToast("QR code", "Cannot download QR code with logo due to security restrictions. Try taking a screenshot instead.");
        return;
      }

      showFetchErrorToast("QR code", "Failed to download QR code due to security restrictions");
    }
  };

  const selectedItem = items.find((f) => String(f.id) === String(selectedId));

  const filterFormDocumentRows = useMemo(
    () => createFormDocumentRowFilter(items, CUSTOM_URL_SELECTION_ID),
    [items]
  );

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <div className="container mx-auto py-8">
        <Button
          variant="ghost"
          className="mb-6"
          onClick={() => router.push(`/workspace/${id}/board/${boardId}`)}
        >
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back to Board
        </Button>

        <div className="space-y-6">
          {/* Page Header */}
          <Card className="p-6 shadow-lg card-hover">
            <div className="flex items-center gap-4">
              <div className="bg-primary/10 w-12 h-12 rounded-full flex items-center justify-center">
                <QrCode className="h-6 w-6 text-primary" />
              </div>
              <div>
                <h1 className="text-3xl font-bold mb-2 text-foreground">
                  QR Generator
                </h1>
                <p className="text-muted-foreground">
                  Create QR codes for your forms, documents, or any other links.
                </p>
              </div>
            </div>
          </Card>

          {loading ? (
            <Card className="p-6">
              <div className="text-center py-8">
                <Spinner />
                <p className="mt-4 text-muted-foreground">Loading...</p>
              </div>
            </Card>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <QrGeneratorSourceCard
                customUrlSelectionId={CUSTOM_URL_SELECTION_ID}
                comboOpen={comboOpen}
                setComboOpen={setComboOpen}
                selectedId={selectedId}
                setSelectedId={setSelectedId}
                customUrl={customUrl}
                setCustomUrl={setCustomUrl}
                items={items}
                filterFormDocumentRows={filterFormDocumentRows}
                drawLogo={drawLogo}
                setDrawLogo={setDrawLogo}
                business={business}
                generating={generating}
                onGenerateQr={() => void generateQRCode()}
                resolveUrlToEncode={resolveUrlToEncode}
              />
              <QrGeneratorOutputCard
                canvasRef={canvasRef}
                qrCodeGenerated={qrCodeGenerated}
                lastGeneratedUrl={lastGeneratedUrl}
                selectedItemUrl={selectedItem?.url}
                copyQRCodeToClipboard={copyQRCodeToClipboard}
                downloadQRCode={downloadQRCode}
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}