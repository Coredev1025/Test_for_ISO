"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import Spinner from "@/components/ui/spin";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { HelpCircle } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { SyncStatus } from "@/app/context";
import { MONTH_VALUE_LABELS } from "./monthlyStatementConstants";

export type MonthlyStatementFilterCardProps = {
  selectedParticipant: string;
  setSelectedParticipant: Dispatch<SetStateAction<string>>;
  loadingParticipants: boolean;
  uniqueParticipants: string[];
  selectedMonth: string;
  setSelectedMonth: Dispatch<SetStateAction<string>>;
  selectedYear: string;
  setSelectedYear: Dispatch<SetStateAction<string>>;
  syncStatuses: SyncStatus[];
  boardId: string;
  isManualSyncing: boolean;
  handleManualSync: () => Promise<void>;
  setShowHelpDialog: Dispatch<SetStateAction<boolean>>;
  fetchStatementData: () => Promise<void>;
  loading: boolean;
  isStatementPdfExporting: boolean;
};

export function MonthlyStatementFilterCard({
  selectedParticipant,
  setSelectedParticipant,
  loadingParticipants,
  uniqueParticipants,
  selectedMonth,
  setSelectedMonth,
  selectedYear,
  setSelectedYear,
  syncStatuses,
  boardId,
  isManualSyncing,
  handleManualSync,
  setShowHelpDialog,
  fetchStatementData,
  loading,
  isStatementPdfExporting,
}: MonthlyStatementFilterCardProps) {
  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: 5 }, (_, i) => (currentYear - i).toString());

  const manualSyncBusy = syncStatuses.some(
    (sync) =>
      sync.boardId === boardId && (sync.status === "started" || sync.status === "in-progress"),
  );

  return (
    <Card className="p-6 mb-6 shadow-lg print:hidden">
      <div className="flex flex-nowrap items-end gap-4 overflow-x-auto pb-2">
        <div className="space-y-2 flex-shrink-0 min-w-[200px]">
          <label className="text-sm font-medium">Participant</label>
          <Select
            value={selectedParticipant}
            onValueChange={setSelectedParticipant}
            disabled={loadingParticipants}
          >
            <SelectTrigger>
              <SelectValue
                placeholder={loadingParticipants ? "Loading participants..." : "Select participant"}
              />
            </SelectTrigger>
            <SelectContent>
              {loadingParticipants ? (
                <SelectItem value="loading" disabled>
                  Loading...
                </SelectItem>
              ) : uniqueParticipants.length > 0 ? (
                uniqueParticipants.map((participant) => (
                  <SelectItem key={participant} value={participant}>
                    {participant}
                  </SelectItem>
                ))
              ) : (
                <SelectItem value="none" disabled>
                  No participants found
                </SelectItem>
              )}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2 flex-shrink-0 min-w-[160px]">
          <label className="text-sm font-medium">Month</label>
          <Select value={selectedMonth} onValueChange={setSelectedMonth}>
            <SelectTrigger>
              <SelectValue placeholder="Select month" />
            </SelectTrigger>
            <SelectContent>
              {MONTH_VALUE_LABELS.map((month) => (
                <SelectItem key={month.value} value={month.value}>
                  {month.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2 flex-shrink-0 min-w-[120px]">
          <label className="text-sm font-medium">Year</label>
          <Select value={selectedYear} onValueChange={setSelectedYear}>
            <SelectTrigger>
              <SelectValue placeholder="Select year" />
            </SelectTrigger>
            <SelectContent>
              {years.map((year) => (
                <SelectItem key={year} value={year}>
                  {year}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex-shrink-0">
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="secondary"
                  className="gap-2"
                  onClick={handleManualSync}
                  disabled={isManualSyncing || manualSyncBusy}
                >
                  {isManualSyncing ? (
                    <>
                      <Spinner className="h-4 w-4" />
                      Syncing...
                    </>
                  ) : (
                    <>Resync Data</>
                  )}
                  <HelpCircle
                    className="h-4 w-4"
                    aria-label="Learn more about Resync Data"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowHelpDialog(true);
                    }}
                  />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                It downloads brand-new data from the server, including any edits and new records.
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>

        <div className="flex-shrink-0">
          <Button
            onClick={fetchStatementData}
            disabled={
              loading ||
              isStatementPdfExporting ||
              !selectedParticipant ||
              !selectedMonth ||
              !selectedYear
            }
          >
            {loading && !isStatementPdfExporting ? <Spinner /> : "Load Statement"}
          </Button>
        </div>
      </div>
    </Card>
  );
}
