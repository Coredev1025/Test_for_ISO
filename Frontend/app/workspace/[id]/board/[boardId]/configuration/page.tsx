"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ArrowLeft, Settings, Wand2, Loader2 } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { Header } from "@/components/ui/header";
import { useEffect, useState } from "react";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useAppContext } from "@/app/context";
import axios from "@/app/utils/axiosConfig";
import { showSaveSuccessToast, showSaveErrorToast, showFetchSuccessToast, showFetchErrorToast, showUpdateSuccessToast, showUpdateErrorToast } from "@/lib/toast-utils";
import { Checkbox } from "@/components/ui/checkbox";
import { isOwnerOrSupport } from "@/lib/access";

// Define the attribute type as a literal union type
type AttributeType = "Text" | "Long Text";

interface ISOAttribute {
  id: string;
  name: string;
  type: AttributeType;
}

type BoardLabel = 'Job Management' | 'Care Management - NDIS - Certification' | 'Care Management - NDIS - Verification' | 'Care Management - SaH' | 'Care Management - SaH - Low Cat' | 'No Label';

const BOARD_LABELS: NonNullable<BoardLabel>[] = [
  'Job Management',
  'Care Management - NDIS - Certification',
  'Care Management - NDIS - Verification',
  'Care Management - SaH',
  'Care Management - SaH - Low Cat',
  'No Label'
];

const LABEL_COLORS: Record<NonNullable<BoardLabel>, string> = {
  'Job Management': 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-300',
  'Care Management - NDIS - Certification': 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-300',
  'Care Management - NDIS - Verification': 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900 dark:text-indigo-300',
  'Care Management - SaH': 'bg-teal-100 text-teal-800 dark:bg-teal-900 dark:text-teal-300',
  'Care Management - SaH - Low Cat': 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900 dark:text-cyan-300',
  'No Label': 'bg-gray-100 text-gray-800 dark:bg-gray-900 dark:text-gray-300'
};

interface SuggestionDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  suggestion: string | null;
  reason: string;
}

interface Board {
  id: string;
  name: string;
  label: string;
  attributeId: string;
  pdfAttributeId: string;
  syncData: boolean;
}

function SuggestionDialog({ isOpen, onClose, onConfirm, suggestion, reason }: SuggestionDialogProps) {
  return (
    <AlertDialog open={isOpen} onOpenChange={onClose}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Label Suggestion</AlertDialogTitle>
          <AlertDialogDescription>
            {reason}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onClose}>No, keep current</AlertDialogCancel>
          {suggestion && (
            <AlertDialogAction onClick={onConfirm}>Yes, update label</AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export default function ConfigurationPage() {
  const router = useRouter();
  const pathname = usePathname();
  const id = pathname.split("/")[2];
  const boardId = pathname.split("/")[4];
  const { workspaces, user, setCurrentWorkspaceId } = useAppContext();
  const [board, setBoard] = useState<Board>();
  const [selectedAttribute, setSelectedAttribute] = useState<string>("");
  const [selectedPdfAttribute, setSelectedPdfAttribute] = useState<string>("");
  const [boardLabel, setBoardLabel] = useState<BoardLabel>('No Label');
  const [isoAttributes, setIsoAttributes] = useState<ISOAttribute[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [suggestionDialog, setSuggestionDialog] = useState<{
    isOpen: boolean;
    suggestion: BoardLabel;
    reason: string;
  }>({
    isOpen: false,
    suggestion: 'No Label',
    reason: ''
  });
  const [updateAutomation, setUpdateAutomation] = useState(false);
  const [syncData, setSyncData] = useState(false);

  useEffect(() => {
    if (id) {
      setCurrentWorkspaceId(id);
    }
    return () => {
      setCurrentWorkspaceId(null);
    };
  }, [id, setCurrentWorkspaceId]);

  const hasAccess = isOwnerOrSupport(user);

  useEffect(() => {
    if (!hasAccess) {
      router.replace("/workspace/access-denied");
    }
  }, [hasAccess, router]);

  useEffect(() => {
    if (!hasAccess || !id || !boardId) return;
    const abortController = new AbortController();

    const fetchAttributes = async () => {
      try {
        const response = await axios.get(
          `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/boards/attribute?workspaceId=${id}&boardId=${boardId}`,
          {
            signal: abortController.signal
          }
        );

        const attributes = response.data.attributes;
        const formattedAttributes = attributes.map((attr: any) => {
          return {
            id: attr.id, name: attr.name, type: attr.type == "text" ? "Text" : "Long Text"
          }
        });

        // Sort attributes alphabetically by name
        const sortedAttributes = formattedAttributes.sort((a: any, b: any) =>
          a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
        );

        setIsoAttributes(sortedAttributes);
        showFetchSuccessToast("Board attributes");
      } catch (error: any) {
        if (error.name != "CanceledError" && error.name != "AbortError") {
          console.error("Error fetching attributes:", error);
          showFetchErrorToast("board attributes", error.response?.data?.message || "Failed to load board attributes");
        }
      }
    };

    fetchAttributes();

    return () => {
      abortController.abort();
    };
  }, [hasAccess, id, boardId]);

  useEffect(() => {
    if (!hasAccess || !boardId) return;
    const abortController = new AbortController();

    const fetchBoards = async () => {
      try {
        const boardResponse = await axios.get(
          `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/boards?id=${boardId}`,
          {
            signal: abortController.signal
          }
        );
        const boardData = { id: boardId, name: boardResponse.data.board.name, label: boardResponse.data.board?.label || 'No Label', attributeId: boardResponse.data.board?.attribute?.id || '', pdfAttributeId: boardResponse.data.board?.pdfAttribute?.id || '', syncData: boardResponse.data.board?.syncData || false };
        setBoard(boardData);
        setSelectedAttribute(boardResponse.data.board?.attribute?.id || '');
        setSelectedPdfAttribute(boardResponse.data.board?.pdfAttribute?.id || '');
        setBoardLabel(boardResponse.data.board?.label || 'No Label');
        setSyncData(boardResponse.data.board?.syncData || false);
        showFetchSuccessToast("Board configuration");
      } catch (error: any) {
        if (error.name != "CanceledError" && error.name != "AbortError") {
          console.error("Error fetching board:", error);
          showFetchErrorToast("board configuration", error.response?.data?.message || "Failed to load board configuration");
        }
        setBoard({ id: boardId, name: '', label: 'No Label', attributeId: '', pdfAttributeId: '', syncData: false });
        setSelectedAttribute('');
        setSelectedPdfAttribute('');
        setSyncData(false);
        return;
      }
    };

    fetchBoards();

    return () => {
      abortController.abort();
    };
  }, [hasAccess, boardId]);

  const workspace = workspaces.find(workspace => workspace.id.toString() === id);

  if (!hasAccess) {
    return null;
  }

  if (!workspace || !board) {
    return null;
  }

  const suggestLabel = () => {
    const name = (board?.name ?? '').toLowerCase();
    let suggestion: BoardLabel = 'No Label';
    let reason = '';

    const hasSah = name.includes('sah');
    const hasLowCat = name.includes('low cat') || name.includes('low-cat');
    const hasNdis = name.includes('ndis');
    const hasVerification = name.includes('verification');

    if (name.includes('job management')) {
      suggestion = 'Job Management';
      reason = "Based on the board name containing 'Job Management', we suggest labeling this as a Job Management board.";
    } else if (hasSah && hasLowCat) {
      suggestion = 'Care Management - SaH - Low Cat';
      reason = "Based on the board name containing 'SaH' and 'Low Cat', we suggest labeling this as a Care Management - SaH - Low Cat board.";
    } else if (hasSah) {
      suggestion = 'Care Management - SaH';
      reason = "Based on the board name containing 'SaH', we suggest labeling this as a Care Management - SaH board.";
    } else if (hasNdis && hasVerification) {
      suggestion = 'Care Management - NDIS - Verification';
      reason = "Based on the board name containing 'NDIS' and 'Verification', we suggest labeling this as a Care Management - NDIS - Verification board.";
    } else if (hasNdis) {
      suggestion = 'Care Management - NDIS - Certification';
      reason = "Based on the board name containing 'NDIS', we suggest labeling this as a Care Management - NDIS - Certification board.";
    } else {
      reason = "We couldn't automatically determine the board type based on its name. Please select a label manually if needed.";
    }

    setSuggestionDialog({
      isOpen: true,
      suggestion,
      reason
    });
  };

  const handleSuggestionConfirm = () => {
    setBoardLabel(suggestionDialog.suggestion);
    setUpdateAutomation(false); // Reset automation when label changes
    setSuggestionDialog(prev => ({ ...prev, isOpen: false }));
  };

  const handleSaveConfiguration = async () => {
    setIsSaving(true);
    try {
      const attr = isoAttributes.find(item => item.id == selectedAttribute);
      const pdfAttr = isoAttributes.find(item => item.id == selectedPdfAttribute);

      const response = await axios.put(
        `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/boards`,
        { ...board, label: boardLabel, attribute: { id: selectedAttribute, name: attr?.name }, pdfAttribute: { id: selectedPdfAttribute, name: pdfAttr?.name }, syncData, boardId, workspaceId: id },
        {}
      );

      if (response.status === 200) {
        showSaveSuccessToast("Board configuration");
      }
    } catch (error: any) {
      console.error("Error saving board configuration:", error);
      showSaveErrorToast("board configuration", error.response?.data?.message || "Failed to save board configuration");
    }
    if (updateAutomation) {
      try {
        const automationResponse = await axios.put(
          `${process.env.NEXT_PUBLIC_BACKEND_URL}/api/automation/${id}/${boardId}`,
          {}
        );
        if (automationResponse.status === 200) {
          showUpdateSuccessToast("Portal automation");
        } else {
          showUpdateErrorToast("Portal automation", automationResponse.data?.message || "Failed to update portal automation");
        }
      } catch (error: any) {
        console.error("Error updating automation:", error);
        showUpdateErrorToast("Portal automation", error.response?.data?.message || "Failed to update portal automation");
      }
    }
    setIsSaving(false);
  };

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

        <div className="space-y-6 max-w-3xl mx-auto">
          <Card className="p-6">
            <div className="flex items-center gap-3 mb-6">
              <div className="bg-primary/10 w-12 h-12 rounded-full flex items-center justify-center">
                <Settings className="h-6 w-6 text-primary" />
              </div>
              <div>
                <h1 className="text-2xl font-bold">Board Configuration</h1>
                <p className="text-muted-foreground">
                  Configure board settings and integrations
                </p>
              </div>
            </div>

            <div className="space-y-8">
              {/* Board Label Configuration */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-semibold">Board Label</h2>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={suggestLabel}
                    className="gap-2"
                  >
                    <Wand2 className="h-4 w-4" />
                    Suggest Label
                  </Button>
                </div>
                <p className="text-sm text-muted-foreground">
                  Labels determine which integration features are available for this board.
                  Different board types have access to specific automation features and integrations.
                </p>
                <div className="space-y-2">
                  <Select
                    value={boardLabel || "No Label"}
                    onValueChange={(value) => {
                      const newLabel = value as BoardLabel;
                      setBoardLabel(newLabel);
                      setUpdateAutomation(false); // Reset automation when label changes
                    }}
                  >
                    <SelectTrigger className="w-[200px]">
                      <SelectValue>
                        {boardLabel ? (
                          <Badge variant="outline" className={LABEL_COLORS[boardLabel]}>
                            {boardLabel}
                          </Badge>
                        ) : (
                          <Badge variant="outline" className={LABEL_COLORS['No Label']}>
                            No Label
                          </Badge>
                        )}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {BOARD_LABELS.map((label) => (
                        <SelectItem key={label} value={label}>
                          <Badge variant="outline" className={LABEL_COLORS[label]}>
                            {label}
                          </Badge>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {boardLabel && (
                    <p className="text-sm text-muted-foreground">
                      This board will use {boardLabel.toLowerCase()} specific features and automations.
                    </p>
                  )}
                </div>
              </div>

              <div className="border-t" />

              {/* Sync Data Configuration */}
              <div className="space-y-4">
                <h2 className="text-lg font-semibold">Data Synchronization</h2>
                <p className="text-sm text-muted-foreground">
                  Enable automatic synchronization of data from ISO+™ to Portal database.
                  When enabled, this board will automatically sync data changes from ISO+™ to keep the Portal database up to date.
                </p>
                <div className="space-y-2">
                  <div className="flex items-center space-x-2">
                    <Checkbox
                      id="sync-data"
                      checked={syncData}
                      onCheckedChange={(checked) => setSyncData(!!checked)}
                    />
                    <label
                      htmlFor="sync-data"
                      className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
                    >
                      Sync data from ISO+™ to Portal database
                    </label>
                  </div>
                  {syncData && (
                    <p className="text-sm text-muted-foreground">
                      Data synchronization is enabled. Changes in ISO+™ will be automatically synced to the Portal database.
                    </p>
                  )}
                </div>
              </div>

              <div className="border-t" />

              {/* ISO+ Attribute Configuration */}
              <div className="space-y-4">
                <h2 className="text-lg font-semibold">Integration Message Configuration</h2>
                <p className="text-sm text-muted-foreground">
                  Select which ISO+™ attribute should be used for integration status updates, progress messages,
                  and user notifications during automated processes.
                </p>
                <div className="space-y-2">
                  <Label htmlFor="attribute">ISO+™ Attribute for Messages</Label>
                  <Select value={selectedAttribute} onValueChange={setSelectedAttribute}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select an attribute" />
                    </SelectTrigger>
                    <SelectContent>
                      {isoAttributes.filter(attr => attr.type.toLowerCase().includes("long")).map((attr) => (
                        <SelectItem key={attr.id} value={attr.id} defaultValue={selectedAttribute}>
                          <div className="flex items-center justify-between w-full">
                            <span>{attr.name}</span>
                            <Badge variant="outline" className="ml-2">
                              {attr.type}
                            </Badge>
                          </div>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="border-t" />

              {/* PDF Attribute Configuration */}
              <div className="space-y-4">
                <h2 className="text-lg font-semibold">PDF Link Configuration</h2>
                <p className="text-sm text-muted-foreground">
                  Select which ISO+™ attribute should be used for storing PDF links and documents
                  that will be accessible through the integration.
                </p>
                <div className="space-y-2">
                  <Label htmlFor="pdfAttribute">ISO+™ Attribute for PDF Links</Label>
                  <Select value={selectedPdfAttribute} onValueChange={setSelectedPdfAttribute}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select an attribute for PDF links" />
                    </SelectTrigger>
                    <SelectContent>
                      {isoAttributes.filter(attr => attr.type.toLowerCase().includes("long")).map((attr) => (
                        <SelectItem key={attr.id} value={attr.id} defaultValue={selectedPdfAttribute}>
                          <div className="flex items-center justify-between w-full">
                            <span>{attr.name}</span>
                            <Badge variant="outline" className="ml-2">
                              {attr.type}
                            </Badge>
                          </div>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="border-t" />

              {/* Automation Webhooks Configuration */}
              <div className="space-y-4">
                <h2 className="text-lg font-semibold">Portal Automation</h2>

                <div className="space-y-4">
                  <div className="flex items-center space-x-2">
                    <Checkbox
                      id="automation-enabled"
                      checked={updateAutomation}
                      onCheckedChange={(checked) => setUpdateAutomation(!!checked)}
                    />
                    <label
                      htmlFor="automation-enabled"
                      className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70"
                    >
                      Update Portal Automation
                    </label>
                  </div>
                </div>
              </div>

              <div className="border-t pt-6">
                <Button
                  onClick={handleSaveConfiguration}
                  className="w-full"
                  size="lg"
                  disabled={isSaving}
                >
                  {isSaving ? (
                    <span className="flex items-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Saving...
                    </span>
                  ) : (
                    "Save Configuration"
                  )}
                </Button>
              </div>
            </div>
          </Card>
        </div>
      </div>

      <SuggestionDialog
        isOpen={suggestionDialog.isOpen}
        onClose={() => setSuggestionDialog(prev => ({ ...prev, isOpen: false }))}
        onConfirm={handleSuggestionConfirm}
        suggestion={suggestionDialog.suggestion}
        reason={suggestionDialog.reason}
      />
    </div>
  );
}