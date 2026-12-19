"use client";

import { DynamicIcon } from "@/components/IconPicker";
import { Panel, PanelHeader } from "@/components/AppShell";
import { CategorySpending, Currency } from "@/models/wallets";
import { formatCurrency } from "@/lib/currency";
import { useTranslation } from "react-i18next";

interface CategoryBreakdownProps {
  data: CategorySpending[];
  title?: string;
  description?: string;
  currency?: Currency;
}

export function CategoryBreakdown({
  data,
  title,
  description,
  currency,
}: CategoryBreakdownProps) {
  const { t } = useTranslation();
  return (
    <Panel>
      <PanelHeader
        title={title ?? t("general.categoryBreakdown.title")}
        note={description ?? t("general.categoryBreakdown.description")}
      />
      {data.length === 0 ? (
        <p className="px-5 py-8 text-center text-muted-foreground">{t("general.categoryBreakdown.empty")}</p>
      ) : (
        <ul className="flex flex-col gap-3 px-5 py-4">
          {data.map((row) => {
            const amount = Math.abs(Number(row.total_amount));
            const pct = Math.min(100, Math.max(0, row.percentage));
            const key = row.category_id ?? "uncategorized";
            return (
              <li key={key} className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <span
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md"
                    style={{ backgroundColor: row.category_color + "20", color: row.category_color }}
                  >
                    <DynamicIcon name={row.category_icon} className="h-3.5 w-3.5" />
                  </span>
                  <span className="min-w-0 truncate font-medium">{row.category_name}</span>
                  <span className="ml-auto shrink-0 font-mono text-[13px] font-semibold tabular-nums">
                    {formatCurrency(amount, currency)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#EEEDE7]">
                    <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: row.category_color }} />
                  </div>
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                    {t("common.entries", { count: row.transaction_count })} · {pct.toFixed(0)}%
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
