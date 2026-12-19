"use client";

import { ArrowLeftRight, Edit, Loader2, Undo2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocale } from "@/i18n/useLocale";
import { Button } from "@/components/ui/button";
import { Currency, Transaction } from "@/models/wallets";
import { formatCurrency } from "@/lib/currency";
import { addDays, dayLabel } from "@/lib/dates";
import { cn } from "@/lib/utils";

export function dayOf(tx: Transaction): string {
  return tx.date.slice(0, 10);
}

export function refundLeft(tx: Transaction): number {
  return Math.round((Number(tx.refund_expected || 0) - Number(tx.refund_received || 0)) * 100) / 100;
}

type Group =
  | { kind: "day"; day: string; rows: Transaction[] }
  | { kind: "empty-run"; from: string; to: string; count: number };

/**
 * Days newest first. In "period" mode every day from `to` down to `from` is
 * listed, and runs of empty days (other than the selected one) fold into one
 * line, so the day being logged stays near the top. In "results" mode only
 * days with rows are listed (search results).
 */
function buildGroups(
  transactions: Transaction[],
  mode: "period" | "results",
  from: string,
  to: string,
  selected: string
): Group[] {
  const byDay: Record<string, Transaction[]> = {};
  for (const tx of transactions) (byDay[dayOf(tx)] ??= []).push(tx);

  if (mode === "results") {
    return Object.keys(byDay)
      .sort()
      .reverse()
      .map((day) => ({ kind: "day" as const, day, rows: byDay[day] }));
  }

  const groups: Group[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length === 1) groups.push({ kind: "day", day: run[0], rows: [] });
    if (run.length > 1) groups.push({ kind: "empty-run", from: run[run.length - 1], to: run[0], count: run.length });
    run = [];
  };
  for (let day = to; day >= from; day = addDays(day, -1)) {
    const rows = byDay[day] ?? [];
    if (rows.length === 0 && day !== selected) {
      run.push(day);
      continue;
    }
    flush();
    groups.push({ kind: "day", day, rows });
  }
  flush();
  return groups;
}

interface Props {
  transactions: Transaction[];
  mode: "period" | "results";
  from: string;
  to: string;
  selected: string;
  currency: Currency;
  highlightId: string | null;
  loadingTransferId: string | null;
  onPickDay: (day: string) => void;
  onEdit: (tx: Transaction) => void;
  onEditTransfer: (tx: Transaction) => void;
  onDelete: (tx: Transaction) => void;
}

export function DayGroupedList(props: Props) {
  const { transactions, mode, from, to, selected, currency, onPickDay } = props;
  const groups = buildGroups(transactions, mode, from, to, selected);
  const { t } = useTranslation();
  const { locale } = useLocale();

  return (
    <div>
      {groups.map((g) => {
        if (g.kind === "empty-run") {
          return (
            <button
              key={`run-${g.to}`}
              type="button"
              onClick={() => onPickDay(g.from)}
              className="flex w-full items-center gap-2.5 border-b bg-[#FAFAF7] px-4 py-1.5 text-left text-xs text-muted-foreground hover:bg-muted/50 sm:px-5"
            >
              <span>{dayLabel(g.from, locale)} – {dayLabel(g.to, locale)}</span>
              <span>{t("wallet.list.emptyRun", { count: g.count })}</span>
            </button>
          );
        }
        const isSel = mode === "period" && g.day === selected;
        const total = g.rows.reduce((s, tx) => s + Number(tx.amount), 0);
        const rows = [...g.rows].reverse();
        return (
          <div key={g.day} className="border-b last:border-b-0">
            <button
              type="button"
              onClick={() => onPickDay(g.day)}
              className={cn(
                "flex w-full items-center gap-2.5 px-4 text-left sm:px-5",
                g.rows.length || isSel ? "py-2.5" : "py-1.5 text-xs text-muted-foreground",
                isSel ? "bg-[#F2F7F3] shadow-[inset_3px_0_0_#2F7D5B]" : "hover:bg-muted/40"
              )}
            >
              <span className="font-semibold">
                {isSel ? t("wallet.list.logging") : ""}
                {dayLabel(g.day, locale)}
                {mode === "results" ? `.${g.day.slice(0, 4)}` : ""}
              </span>
              <span className="text-xs text-muted-foreground">
                {g.rows.length ? t("common.entries", { count: g.rows.length }) : t("wallet.list.noEntries")}
              </span>
              {g.rows.length > 0 && (
                <span className="ml-auto font-mono font-semibold tabular-nums">{formatCurrency(total, currency)}</span>
              )}
            </button>
            {rows.map((tx) =>
              tx.transfer_ref ? (
                <TransferRow key={tx.id} tx={tx} {...props} />
              ) : (
                <TxRow key={tx.id} tx={tx} {...props} />
              )
            )}
          </div>
        );
      })}
    </div>
  );
}

function TxRow({ tx, currency, highlightId, onEdit, onDelete }: Props & { tx: Transaction }) {
  const { t } = useTranslation();
  const left = refundLeft(tx);
  const amount = Number(tx.amount);
  return (
    <div className="flex min-h-[38px] items-center gap-x-3 py-1 pl-5 pr-2 sm:pl-8">
      <span
        className={cn(
          "hidden w-[130px] shrink-0 items-center gap-1.5 truncate text-xs sm:inline-flex",
          tx.category ? "text-foreground/75" : "text-orange-800"
        )}
      >
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: tx.category?.color ?? "#B8B5AB" }} />
        {tx.category?.name ?? t("common.uncategorized")}
      </span>
      <button
        type="button"
        onClick={() => onEdit(tx)}
        className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-left hover:underline sm:min-w-[120px]"
      >
        <span
          className="h-2 w-2 shrink-0 rounded-full sm:hidden"
          style={{ backgroundColor: tx.category?.color ?? "#B8B5AB" }}
          aria-label={tx.category?.name ?? t("common.uncategorized")}
        />
        <span className="truncate">{tx.note}</span>
        {tx.tags.map((tag) => (
          <span key={tag.id} className="whitespace-nowrap text-xs text-blue-700">#{tag.name}</span>
        ))}
        {left > 0 && (
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-semibold text-orange-800">
            <Undo2 className="h-3 w-3" />
            {t("wallet.list.toComeBack", { amount: formatCurrency(left, currency) })}
          </span>
        )}
      </button>
      <span
        className={cn(
          "font-mono text-[13px] font-semibold tabular-nums",
          amount > 0 && "text-green-700",
          tx.id === highlightId && "rounded bg-yellow-100 px-1"
        )}
      >
        {formatCurrency(amount, currency)}
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7 text-muted-foreground"
        aria-label={t("wallet.list.deleteNote", { note: tx.note })}
        onClick={() => onDelete(tx)}
      >
        <X className="h-4 w-4" />
      </Button>
    </div>
  );
}

function TransferRow({ tx, currency, loadingTransferId, onEditTransfer }: Props & { tx: Transaction }) {
  const { t } = useTranslation();
  const amount = Number(tx.amount);
  const peer = tx.peer_wallet?.name ?? t("wallet.list.anotherWallet");
  return (
    <div className="flex min-h-[38px] items-center gap-3 bg-blue-50/40 py-1 pl-7 pr-2 sm:pl-8">
      <span className="inline-flex w-[130px] shrink-0 items-center gap-1.5 text-xs text-blue-700">
        <ArrowLeftRight className="h-3.5 w-3.5" /> {t("wallet.list.transfer")}
      </span>
      <span className="flex-1 truncate text-blue-800">
        {amount < 0 ? `→ ${peer}` : `← ${peer}`}
        {tx.note ? <span className="text-muted-foreground"> · {tx.note}</span> : null}
      </span>
      <span className={cn("font-mono text-[13px] font-semibold tabular-nums", amount > 0 && "text-green-700")}>
        {formatCurrency(amount, currency)}
      </span>
      <Button
        variant="ghost"
        size="icon"
        className="h-7 w-7 text-muted-foreground"
        aria-label={t("wallet.list.editTransfer")}
        disabled={loadingTransferId !== null}
        onClick={() => onEditTransfer(tx)}
      >
        {loadingTransferId === tx.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Edit className="h-4 w-4" />}
      </Button>
    </div>
  );
}
