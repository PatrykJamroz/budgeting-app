"use client";

import { Panel, PanelHeader } from "@/components/AppShell";
import {
  ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { MonthlyTrendPoint } from "@/models/wallets";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { useTranslation } from "react-i18next";
import { useLocale } from "@/i18n/useLocale";
import { shortMonthYearLabel } from "@/lib/dates";

interface MonthlyTrendChartProps {
  data: MonthlyTrendPoint[];
}

function formatMonthLabel(month: string, locale: string): string {
  // "2026-04" → "Apr 2026"
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return month;
  return shortMonthYearLabel(y, m - 1, locale);
}

export function MonthlyTrendChart({ data }: MonthlyTrendChartProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const chartConfig = {
    income: { label: t("common.income"), color: "#2F7D5B" },
    expenses: { label: t("common.expenses"), color: "#B91C1C" },
    net: { label: t("general.trend.net"), color: "#6B6A63" },
  } satisfies ChartConfig;
  const points = data.map((d) => ({
    month: formatMonthLabel(d.month, locale),
    income: Number(d.income),
    expenses: Number(d.expenses),
    net: Number(d.net),
  }));

  return (
    <Panel>
      <PanelHeader title={t("general.trend.title")} note={t("general.trend.note")} />
      <div className="px-5 py-4">
        {points.length < 2 ? (
          <p className="py-8 text-center text-muted-foreground">
            {t("general.trend.empty")}
          </p>
        ) : (
          <ChartContainer config={chartConfig} className="h-[260px] w-full">
            <LineChart data={points} margin={{ left: 8, right: 8, top: 8, bottom: 8 }}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} />
              <YAxis tickLine={false} axisLine={false} tickMargin={8} width={50} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <ChartLegend content={<ChartLegendContent />} />
              <Line
                dataKey="income"
                type="monotone"
                stroke="var(--color-income)"
                strokeWidth={2}
                dot={{ r: 3 }}
              />
              <Line
                dataKey="expenses"
                type="monotone"
                stroke="var(--color-expenses)"
                strokeWidth={2}
                dot={{ r: 3 }}
              />
              <Line
                dataKey="net"
                type="monotone"
                stroke="var(--color-net)"
                strokeWidth={2}
                strokeDasharray="4 4"
                dot={{ r: 3 }}
              />
            </LineChart>
          </ChartContainer>
        )}
      </div>
    </Panel>
  );
}
