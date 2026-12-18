"use client";

import { axiosInstance } from "@/api/axiosInstance";
import ProtectedRoute from "@/components/ProtectedRoute";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import { DynamicIcon } from "@/components/IconPicker";
import {
  AppShell, EXPENSE_TEXT, HeadlineFigure, INCOME_TEXT, PageMessage, Panel, PanelHeader, Stat,
} from "@/components/AppShell";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { WalletMetricsResponse } from "@/models/wallets";
import { CategoryBreakdown } from "@/components/CategoryBreakdown";
import { formatCurrency } from "@/lib/currency";
import { dayLabel, MONTH_NAMES } from "@/lib/dates";

export default function WalletMetricsPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<WalletMetricsResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  useEffect(() => {
    if (!params.id) return;
    setIsLoading(true);
    axiosInstance
      .get<WalletMetricsResponse>(`wallets/${params.id}/metrics/`)
      .then((r) => setData(r.data))
      .catch((err) => console.error("Failed to fetch wallet metrics:", err))
      .finally(() => setIsLoading(false));
  }, [params.id]);

  if (isLoading && !data) {
    return (
      <ProtectedRoute>
        <PageMessage loading />
      </ProtectedRoute>
    );
  }

  if (!data) {
    return (
      <ProtectedRoute>
        <PageMessage>
          <p className="text-sm text-muted-foreground">Could not load wallet metrics.</p>
          <Button variant="outline" onClick={() => router.push(`/wallet/${params.id}`)}>Back to wallet</Button>
        </PageMessage>
      </ProtectedRoute>
    );
  }

  const m = data.metrics;
  const net = Number(m.net_this_month);
  const now = new Date();
  const cur = data.currency;

  return (
    <ProtectedRoute>
      <AppShell
        left={
          <>
            <Button variant="outline" className="font-semibold" onClick={() => router.push(`/wallet/${params.id}`)}>
              <ArrowLeft className="mr-1.5 h-4 w-4" /> {data.wallet_name} · {cur.toUpperCase()}
            </Button>
            <h1 className="text-base font-bold">Metrics</h1>
          </>
        }
      >
        <HeadlineFigure label="Balance today" value={formatCurrency(data.balance, cur)} />

        <div className="flex flex-wrap items-start gap-5">
          <div className="flex min-w-0 flex-[999_1_600px] flex-col gap-4">
            <Panel className="overflow-hidden">
              <PanelHeader title={`${MONTH_NAMES[now.getMonth()]} ${now.getFullYear()}`} note="This month" />
              <div className="grid grid-cols-3">
                <Stat label="Income" value={formatCurrency(m.income_this_month, cur)} className={INCOME_TEXT} />
                <Stat label="Expenses" value={formatCurrency(m.expenses_this_month, cur)} className={EXPENSE_TEXT} />
                <Stat
                  label="Net this month"
                  value={`${net > 0 ? "+" : ""}${formatCurrency(net, cur)}`}
                  className={net < 0 ? EXPENSE_TEXT : ""}
                />
              </div>
            </Panel>

            <Panel className="overflow-hidden">
              <PanelHeader title="All time" />
              <div className="grid grid-cols-4">
                <Stat
                  label="Entries"
                  value={String(m.total_transactions)}
                  hint={`${m.income_count} income · ${m.expense_count} expense`}
                />
                <Stat label="Average entry" value={formatCurrency(m.average_transaction, cur)} />
                <Stat label="Largest income" value={formatCurrency(m.largest_income, cur)} className={INCOME_TEXT} />
                <Stat label="Largest expense" value={formatCurrency(m.largest_expense, cur)} className={EXPENSE_TEXT} />
              </div>
            </Panel>

            <Panel className="overflow-hidden">
              <PanelHeader title="Recent entries" note="Newest first" />
              {data.recent_transactions.length === 0 ? (
                <p className="px-5 py-10 text-center text-muted-foreground">No transactions yet.</p>
              ) : (
                <ul>
                  {data.recent_transactions.map((t) => {
                    const amount = Number(t.amount);
                    return (
                      <li key={t.id} className="flex items-center gap-3 border-t px-5 py-2.5 first:border-t-0">
                        <span className="w-20 shrink-0 text-xs text-muted-foreground">{dayLabel(t.date.slice(0, 10))}</span>
                        <span className="min-w-0 flex-1 truncate font-medium">{t.note}</span>
                        {t.category ? (
                          <span className="inline-flex w-44 shrink-0 items-center gap-2 text-[13px] text-muted-foreground">
                            <span
                              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md"
                              style={{ backgroundColor: t.category.color + "20", color: t.category.color }}
                            >
                              <DynamicIcon name={t.category.icon} className="h-3 w-3" />
                            </span>
                            <span className="truncate">{t.category.name}</span>
                          </span>
                        ) : (
                          <span className="w-44 shrink-0 text-[13px] text-muted-foreground">No category</span>
                        )}
                        <span
                          className={`w-32 shrink-0 text-right font-mono text-[13px] font-semibold tabular-nums ${amount > 0 ? INCOME_TEXT : ""}`}
                        >
                          {amount > 0 ? "+" : ""}{formatCurrency(amount, cur)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>
          </div>

          <aside className="flex w-full flex-[1_1_300px] flex-col gap-3.5 lg:max-w-[380px]">
            <CategoryBreakdown data={data.category_breakdown} description="All time" currency={cur} />
          </aside>
        </div>
      </AppShell>
    </ProtectedRoute>
  );
}
