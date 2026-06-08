"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Download, HelpCircle } from "lucide-react";

type InvoiceGeneratorResyncHelpDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function InvoiceGeneratorResyncHelpDialog({
  open,
  onOpenChange,
}: InvoiceGeneratorResyncHelpDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <HelpCircle className="h-5 w-5" />
            Resync Data
          </DialogTitle>
          <DialogDescription>
            Understanding how resync works
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div className="space-y-2">
            <div className="flex items-start gap-3">
              <Download className="h-5 w-5 text-primary mt-0.5 flex-shrink-0" />
              <div>
                <h3 className="font-semibold text-sm">Resync Data</h3>
                <p className="text-sm text-muted-foreground">
                  It downloads brand-new data from the server, including any edits and new records. The button will be disabled while a sync is in progress.
                </p>
              </div>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>Got it</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
