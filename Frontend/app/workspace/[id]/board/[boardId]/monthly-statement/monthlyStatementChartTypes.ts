import type { ChartConfig } from "@/components/ui/chart";

export interface ChartBarDatum {
  name: string;
  label: string;
  shortLabel: string;
  value: number;
  color: string;
}

export interface ChartCardConfig {
  code: string;
  title: string;
  subtitle: string;
  data: ChartBarDatum[];
  metrics: { label: string; value: number }[];
  chartConfig: ChartConfig;
  serviceCount?: number;
  hasData: boolean;
}
