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
import { useTranslation } from "react-i18next";
import { useLocale } from "@/i18n/useLocale";
import { WalletMetricsResponse } from "@/models/wallets";
import { CategoryBreakdown } from "@/components/CategoryBreakdown";
import { formatCurrency } from "@/lib/currency";
import { dayLabel, monthYearLabel } from "@/lib/dates";

export default function WalletMetricsPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const { t } = useTranslation();
  const { locale } = useLocale();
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
          <p className="text-sm text-muted-foreground">{t("wallet.metrics.loadFailed")}</p>
          <Button variant="outline" onClick={() => router.push(`/wallet/${params.id}`)}>{t("wallet.metrics.backToWallet")}</Button>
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
            <h1 className="text-base font-bold">{t("wallet.page.metrics")}</h1>
          </>
        }
      >
        <HeadlineFigure label={t("wallet.page.balanceToday")} value={formatCurrency(data.balance, cur)} />

        <div className="flex flex-wrap items-start gap-5">
          <div className="flex min-w-0 flex-[999_1_600px] flex-col gap-4">
            <Panel className="overflow-hidden">
              <PanelHeader title={monthYearLabel(now.getFullYear(), now.getMonth(), locale)} note={t("wallet.metrics.thisMonth")} />
              <div className="grid grid-cols-3">
                <Stat label={t("common.income")} value={formatCurrency(m.income_this_month, cur)} className={INCOME_TEXT} />
                <Stat label={t("common.expenses")} value={formatCurrency(m.expenses_this_month, cur)} className={EXPENSE_TEXT} />
                <Stat
                  label={t("wallet.metrics.netThisMonth")}
                  value={`${net > 0 ? "+" : ""}${formatCurrency(net, cur)}`}
                  className={net < 0 ? EXPENSE_TEXT : ""}
                />
              </div>
            </Panel>

            <Panel className="overflow-hidden">
              <PanelHeader title={t("wallet.metrics.allTime")} />
              <div className="grid grid-cols-4">
                <Stat
                  label={t("wallet.metrics.entries")}
                  value={String(m.total_transactions)}
                  hint={t("wallet.metrics.countsHint", { income: m.income_count, expense: m.expense_count })}
                />
                <Stat label={t("wallet.metrics.averageEntry")} value={formatCurrency(m.average_transaction, cur)} />
                <Stat label={t("wallet.metrics.largestIncome")} value={formatCurrency(m.largest_income, cur)} className={INCOME_TEXT} />
                <Stat label={t("wallet.metrics.largestExpense")} value={formatCurrency(m.largest_expense, cur)} className={EXPENSE_TEXT} />
              </div>
            </Panel>

            <Panel className="overflow-hidden">
              <PanelHeader title={t("wallet.metrics.recentEntries")} note={t("wallet.metrics.newestFirst")} />
              {data.recent_transactions.length === 0 ? (
                <p className="px-5 py-10 text-center text-muted-foreground">{t("wallet.metrics.noTransactions")}</p>
              ) : (
                <ul>
                  {data.recent_transactions.map((tx) => {
                    const amount = Number(tx.amount);
                    return (
                      <li key={tx.id} className="flex items-center gap-3 border-t px-5 py-2.5 first:border-t-0">
                        <span className="w-20 shrink-0 text-xs text-muted-foreground">{dayLabel(tx.date.slice(0, 10), locale)}</span>
                        <span className="min-w-0 flex-1 truncate font-medium">{tx.note}</span>
                        {tx.category ? (
                          <span className="inline-flex w-44 shrink-0 items-center gap-2 text-[13px] text-muted-foreground">
                            <span
                              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md"
                              style={{ backgroundColor: tx.category.color + "20", color: tx.category.color }}
                            >
                              <DynamicIcon name={tx.category.icon} className="h-3 w-3" />
                            </span>
                            <span className="truncate">{tx.category.name}</span>
                          </span>
                        ) : (
                          <span className="w-44 shrink-0 text-[13px] text-muted-foreground">{t("wallet.metrics.noCategory")}</span>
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
            <CategoryBreakdown data={data.category_breakdown} description={t("wallet.metrics.allTime")} currency={cur} />
          </aside>
        </div>
      </AppShell>
    </ProtectedRoute>
  );
}
