"use client";

/**
 * The wallet page: log and review in one place.
 *
 * Top: balance and the last entry. Then the quick entry line, which logs on
 * the selected day and keeps that day after each save. Below, the selected
 * day's month (or a custom range, or search results) grouped by day, with a
 * side column for the calendar, money expected back, entries that need an
 * update, the budget and goals.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  ArrowLeftRight, BarChart3, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Loader2, MoreHorizontal,
  Plus, Upload, X,
} from "lucide-react";
import { toast } from "sonner";
import { Trans, useTranslation } from "react-i18next";
import { useLocale } from "@/i18n/useLocale";
import { axiosInstance } from "@/api/axiosInstance";
import { exportWalletCsv } from "@/api/exports";
import { fetchTransferPeer } from "@/api/transfers";
import ProtectedRoute from "@/components/ProtectedRoute";
import { UserMenu } from "@/components/UserMenu";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { QuickEntryLine } from "@/components/QuickEntryLine";
import { QuickAddSheet } from "@/components/QuickAddSheet";
import { AIAssistant } from "@/components/AIAssistant";
import { MonthCalendar } from "@/components/MonthCalendar";
import { DayGroupedList, dayOf, refundLeft } from "@/components/DayGroupedList";
import { TransactionDialog, CategoryChange } from "@/components/TransactionDialog";
import { ApplyToSimilarDialog } from "@/components/ApplyToSimilarDialog";
import { CSVImportDialog } from "@/components/CSVImportDialog";
import { WalletTransferDialog } from "@/components/WalletTransferDialog";
import { TransactionSearch } from "@/components/TransactionSearch";
import { BudgetPanel } from "@/components/BudgetPanel";
import { BudgetManagementDialog } from "@/components/BudgetManagementDialog";
import { SavingsGoalsPanel } from "@/components/SavingsGoalsPanel";
import { DeleteWalletDialog } from "@/components/DeleteWalletDialog";
import { WalletDialog } from "@/components/WalletDialog";
import { Stat } from "@/components/AppShell";
import {
  Category, ImportRule, SearchFilters, Tag, Transaction, TransactionSearchResponse, Wallet,
} from "@/models/wallets";
import { ParsedEntry } from "@/lib/quickEntry";
import { formatCurrency } from "@/lib/currency";
import {
  addDays, dayLabel, daysBetween, formatDateForAPI, monthFirst, monthLast, monthYearLabel, parseTypedDate, shiftMonth,
  weekdayShort,
} from "@/lib/dates";

type TransferEditValues = {
  from_wallet_id: string;
  to_wallet_id: string;
  from_amount: number;
  to_amount: number;
  date: string;
  note: string;
};

const EMPTY_FILTERS: SearchFilters = { category: "", tag: "", date_from: "", date_to: "", min_amount: "", max_amount: "" };

export default function WalletPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { t } = useTranslation();
  const { locale } = useLocale();
  const walletId = params.id;
  const today = formatDateForAPI(new Date());

  // Data
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [rules, setRules] = useState<ImportRule[]>([]);
  const [periodTxs, setPeriodTxs] = useState<Transaction[]>([]);
  const [openRefunds, setOpenRefunds] = useState<Transaction[]>([]);
  const [uncategorized, setUncategorized] = useState<Transaction[]>([]);
  const [loadError, setLoadError] = useState(false);

  // Where we are: the selected day (entry date + month shown), or a custom range.
  const [selected, setSelected] = useState<string | null>(null);
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [rangeDraft, setRangeDraft] = useState({ from: "", to: "" });
  const [rangeOpen, setRangeOpen] = useState(false);
  const [dateText, setDateText] = useState<string | null>(null);

  // Entry line
  const [draft, setDraft] = useState("");
  const [expectBack, setExpectBack] = useState(false);
  const [linkTo, setLinkTo] = useState<Transaction | null>(null);
  const [saving, setSaving] = useState(false);
  const [lastSavedId, setLastSavedId] = useState<string | null>(null);
  const entryRef = useRef<HTMLInputElement>(null);

  // Search (all time, paginated)
  const [searchActive, setSearchActive] = useState(false);
  const [searchResults, setSearchResults] = useState<Transaction[]>([]);
  const [searchCursor, setSearchCursor] = useState<string | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const searchRef = useRef<{ query: string; filters: SearchFilters }>({ query: "", filters: EMPTY_FILTERS });
  const sentinelRef = useRef<HTMLDivElement>(null);

  // Dialogs
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [keepDialogOpen, setKeepDialogOpen] = useState(false);
  const [similarOffer, setSimilarOffer] = useState<CategoryChange | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [budgetDialogOpen, setBudgetDialogOpen] = useState(false);
  const [budgetPanelKey, setBudgetPanelKey] = useState(0);
  const [transferOpen, setTransferOpen] = useState(false);
  const [editingTransfer, setEditingTransfer] = useState<Transaction | null>(null);
  const [editTransferValues, setEditTransferValues] = useState<TransferEditValues | null>(null);
  const [loadingTransferId, setLoadingTransferId] = useState<string | null>(null);
  const [deleteWalletOpen, setDeleteWalletOpen] = useState(false);
  const [editWalletOpen, setEditWalletOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);

  // ---- loading -------------------------------------------------------------

  const fetchWallet = useCallback(async () => {
    const res = await axiosInstance.get<Wallet>(`wallets/${walletId}/`);
    setWallet(res.data);
    return res.data;
  }, [walletId]);
  const fetchCategories = useCallback(async () => {
    setCategories((await axiosInstance.get<Category[]>("wallets/categories/")).data);
  }, []);
  const fetchTags = useCallback(async () => {
    setTags((await axiosInstance.get<Tag[]>("wallets/tags/")).data);
  }, []);
  const fetchWorkLists = useCallback(async () => {
    const [refunds, uncat] = await Promise.all([
      axiosInstance.get<Transaction[]>(`wallets/${walletId}/transactions/?awaiting_refund=true`),
      axiosInstance.get<Transaction[]>(`wallets/${walletId}/transactions/?uncategorized=true`),
    ]);
    setOpenRefunds(refunds.data);
    setUncategorized(uncat.data);
  }, [walletId]);

  const periodFrom = range ? range.from : selected ? monthFirst(selected) : null;
  const periodTo = range ? range.to : selected ? monthLast(selected) : null;
  const fetchPeriod = useCallback(async () => {
    if (!periodFrom || !periodTo) return;
    const res = await axiosInstance.get<Transaction[]>(
      `wallets/${walletId}/transactions/?date_from=${periodFrom}&date_to=${periodTo}`
    );
    setPeriodTxs(res.data);
  }, [walletId, periodFrom, periodTo]);

  // First load. Opens on the day after the last entry, so catching up starts
  // where logging stopped (that is today when the wallet is up to date).
  useEffect(() => {
    (async () => {
      try {
        const [w] = await Promise.all([
          fetchWallet(),
          fetchCategories(),
          fetchTags(),
          axiosInstance.get<Wallet[]>("wallets/").then((r) => setWallets(r.data)),
          axiosInstance.get<ImportRule[]>("wallets/import-rules/").then((r) => setRules(r.data)),
          fetchWorkLists(),
        ]);
        const start = w.last_transaction_date ? addDays(w.last_transaction_date, 1) : today;
        setSelected(start > today ? today : start);
      } catch (error) {
        console.error("Failed to load the wallet:", error);
        setLoadError(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletId]);

  useEffect(() => {
    fetchPeriod().catch((error) => console.error("Failed to load transactions:", error));
  }, [fetchPeriod]);

  const refreshSearch = useCallback(async () => {
    const { query, filters } = searchRef.current;
    setSearchLoading(true);
    try {
      const res = await axiosInstance.get<TransactionSearchResponse>(searchUrl(walletId, query, filters));
      setSearchResults(res.data.results);
      setSearchCursor(cursorOf(res.data.next));
    } finally {
      setSearchLoading(false);
    }
  }, [walletId]);

  async function refreshAll() {
    try {
      await Promise.all([fetchPeriod(), fetchWorkLists(), fetchWallet(), searchActive ? refreshSearch() : null]);
      setBudgetPanelKey((k) => k + 1);
    } catch (error) {
      console.error("Failed to refresh:", error);
    }
  }

  // ---- search --------------------------------------------------------------

  async function onSearch(query: string, filters: SearchFilters) {
    const active = Boolean(query.trim()) || Object.values(filters).some(Boolean);
    searchRef.current = { query, filters };
    setSearchActive(active);
    if (!active) {
      setSearchResults([]);
      setSearchCursor(null);
      return;
    }
    try {
      await refreshSearch();
    } catch (error) {
      console.error("Search failed:", error);
    }
  }

  async function loadMoreSearch() {
    if (searchLoading || !searchCursor) return;
    setSearchLoading(true);
    try {
      const { query, filters } = searchRef.current;
      const res = await axiosInstance.get<TransactionSearchResponse>(searchUrl(walletId, query, filters, searchCursor));
      setSearchResults((prev) => [...prev, ...res.data.results]);
      setSearchCursor(cursorOf(res.data.next));
    } catch (error) {
      console.error("Failed to load more results:", error);
    } finally {
      setSearchLoading(false);
    }
  }

  useEffect(() => {
    if (!searchActive) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) loadMoreSearch();
    }, { threshold: 0.1 });
    if (sentinelRef.current) observer.observe(sentinelRef.current);
    return () => observer.disconnect();
  }, [searchActive, searchCursor]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- navigation ----------------------------------------------------------

  const byDay = useMemo(() => {
    const map: Record<string, Transaction[]> = {};
    for (const tx of periodTxs) (map[dayOf(tx)] ??= []).push(tx);
    return map;
  }, [periodTxs]);

  function goTo(day: string) {
    setSelected(day > today ? today : day);
    setDateText(null);
    setRange(null);
  }

  function commitTypedDate() {
    if (dateText === null || !selected) return;
    const parsed = parseTypedDate(dateText, selected.slice(0, 4));
    if (parsed) goTo(parsed);
    else setDateText(null);
  }

  // ---- writing -------------------------------------------------------------

  async function tagIdsFor(names: string[]): Promise<string[]> {
    const ids: string[] = [];
    let created = false;
    for (const name of names) {
      const found = tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
      if (found) ids.push(found.id);
      else {
        ids.push((await axiosInstance.post<Tag>("wallets/tags/", { name })).data.id);
        created = true;
      }
    }
    if (created) fetchTags();
    return ids;
  }

  async function save(parsed: ParsedEntry) {
    if (!wallet || !selected || parsed.amount === null || saving) return;
    setSaving(true);
    try {
      const link = linkTo;
      // Money back is always income, whether or not the user typed "+".
      const amount = link ? Math.abs(parsed.amount) : parsed.amount;
      const back = !link && amount < 0 && (parsed.expectBack || expectBack);
      const note = parsed.note || (link ? `Refund: ${link.note}` : amount > 0 ? "Income" : "Expense");
      const created = (
        await axiosInstance.post<Transaction>(`wallets/${walletId}/transactions/`, {
          note: note.slice(0, 100),
          amount: amount.toFixed(2),
          currency: wallet.currency,
          date: selected,
          category_id: parsed.categoryId ?? (link ? link.category?.id ?? null : null),
          tag_ids: await tagIdsFor(parsed.tagNames),
          refund_expected: back ? Math.abs(amount).toFixed(2) : "0",
        })
      ).data;

      let previousReceived: string | null = null;
      if (link) {
        previousReceived = link.refund_received;
        const received = Math.min(Number(link.refund_expected), Number(link.refund_received) + amount);
        await axiosInstance.patch(`transactions/${link.id}/`, { refund_received: received.toFixed(2) });
      }

      setDraft("");
      setExpectBack(false);
      setLinkTo(null);
      setLastSavedId(created.id);
      await refreshAll();
      entryRef.current?.focus();

      toast.success(
        link
          ? t("wallet.page.toast.savedBack", { amount: formatCurrency(amount, wallet.currency), note: link.note })
          : t("wallet.page.toast.saved", { amount: formatCurrency(amount, wallet.currency), day: dayLabel(selected, locale) }),
        {
          action: {
            label: t("common.undo"),
            onClick: async () => {
              await axiosInstance.delete(`transactions/${created.id}/`);
              if (link && previousReceived !== null) {
                await axiosInstance.patch(`transactions/${link.id}/`, { refund_received: previousReceived });
              }
              await refreshAll();
            },
          },
        }
      );
    } catch (error) {
      console.error("Failed to save:", error);
      toast.error(t("wallet.page.toast.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function remove(tx: Transaction) {
    try {
      await axiosInstance.delete(`transactions/${tx.id}/`);
      await refreshAll();
      toast(t("wallet.page.toast.deleted", { note: tx.note }), {
        action: {
          label: t("common.undo"),
          onClick: async () => {
            await axiosInstance.post(`wallets/${walletId}/transactions/`, {
              note: tx.note,
              amount: tx.amount,
              currency: tx.currency,
              date: dayOf(tx),
              category_id: tx.category?.id ?? null,
              tag_ids: tx.tags.map((t) => t.id),
              refund_expected: tx.refund_expected,
              refund_received: tx.refund_received,
            });
            await refreshAll();
          },
        },
      });
    } catch (error) {
      console.error("Failed to delete:", error);
      toast.error(t("wallet.page.toast.deleteFailed"));
    }
  }

  async function settleRefund(tx: Transaction, how: "all" | "none") {
    if (!wallet || !selected) return;
    try {
      if (how === "all") {
        const left = refundLeft(tx);
        await axiosInstance.post(`wallets/${walletId}/transactions/`, {
          note: `Refund: ${tx.note}`.slice(0, 100),
          amount: left.toFixed(2),
          currency: wallet.currency,
          date: selected,
          category_id: tx.category?.id ?? null,
          tag_ids: [],
        });
        await axiosInstance.patch(`transactions/${tx.id}/`, { refund_received: tx.refund_expected });
        toast.success(t("wallet.page.toast.refundLogged", { amount: formatCurrency(left, wallet.currency), day: dayLabel(selected, locale) }));
      } else {
        await axiosInstance.patch(`transactions/${tx.id}/`, { refund_expected: tx.refund_received });
        toast(t("wallet.page.toast.refundClosed", { note: tx.note }));
      }
      await refreshAll();
    } catch (error) {
      console.error("Failed to update the refund:", error);
      toast.error(t("wallet.page.toast.refundFailed"));
    }
  }

  /**
   * Opens the transfer dialog for an existing transfer. A transfer is two
   * rows, and the clicked row only knows its own amount, so the peer leg is
   * loaded to get the real other amount (a cross-currency transfer would
   * otherwise be rewritten at 1:1).
   */
  async function editTransfer(tx: Transaction) {
    if (loadingTransferId || !wallet) return;
    const peerWallet = tx.peer_wallet;
    if (!tx.transfer_ref || !peerWallet) {
      toast.error(t("wallet.page.toast.transferMissingSide"));
      return;
    }
    setLoadingTransferId(tx.id);
    try {
      let peer: Transaction | null = null;
      try {
        peer = await fetchTransferPeer(peerWallet.id, tx.transfer_ref, tx.date);
      } catch (error) {
        console.error("Failed to load the other side of the transfer:", error);
      }
      const outgoing = Number(tx.amount) < 0;
      let fromAmount: number;
      let toAmount: number;
      if (peer) {
        fromAmount = Math.abs(Number((outgoing ? tx : peer).amount));
        toAmount = Math.abs(Number((outgoing ? peer : tx).amount));
      } else if (peerWallet.currency === wallet.currency) {
        fromAmount = Math.abs(Number(tx.amount));
        toAmount = fromAmount;
      } else {
        toast.error(t("wallet.page.toast.transferLoadFailed"));
        return;
      }
      setEditingTransfer(tx);
      setEditTransferValues({
        from_wallet_id: outgoing ? walletId : peerWallet.id,
        to_wallet_id: outgoing ? peerWallet.id : walletId,
        from_amount: fromAmount,
        to_amount: toAmount,
        date: tx.date,
        note: tx.note,
      });
      setTransferOpen(true);
    } finally {
      setLoadingTransferId(null);
    }
  }

  // ---- render --------------------------------------------------------------

  if (loadError) {
    return (
      <ProtectedRoute>
        <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#F5F4EF]">
          <p className="text-sm text-muted-foreground">{t("wallet.page.loadFailed")}</p>
          <Button variant="outline" onClick={() => window.location.reload()}>{t("wallet.page.tryAgain")}</Button>
        </div>
      </ProtectedRoute>
    );
  }

  if (!wallet || !selected || !periodFrom || !periodTo) {
    return (
      <ProtectedRoute>
        <div className="flex min-h-screen items-center justify-center bg-[#F5F4EF]">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      </ProtectedRoute>
    );
  }

  const last = wallet.last_transaction_date;
  const income = periodTxs.reduce((s, tx) => s + Math.max(0, Number(tx.amount)), 0);
  const expenses = periodTxs.reduce((s, tx) => s + Math.min(0, Number(tx.amount)), 0);
  const expenseCount = periodTxs.filter((tx) => Number(tx.amount) < 0).length;
  const refundTotal = openRefunds.reduce((s, tx) => s + refundLeft(tx), 0);
  const periodTitle = range
    ? `${dayLabel(range.from, locale)}.${range.from.slice(0, 4)} – ${dayLabel(range.to, locale)}.${range.to.slice(0, 4)}`
    : monthYearLabel(Number(selected.slice(0, 4)), Number(selected.slice(5, 7)) - 1, locale);
  const listTo = periodTo > today ? today : periodTo;
  const month = Number(selected.slice(5, 7));
  const year = Number(selected.slice(0, 4));

  return (
    <ProtectedRoute>
      <div className="min-h-screen bg-[#F5F4EF] text-sm text-foreground">
        {/* Top bar */}
        <header className="border-b bg-white">
          <div className="mx-auto flex max-w-[1360px] flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="font-semibold">
                  {wallet.name} · {wallet.currency.toUpperCase()} <ChevronDown className="ml-1 h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-56">
                <DropdownMenuLabel>{t("common.wallets")}</DropdownMenuLabel>
                {wallets.map((w) => (
                  <DropdownMenuItem key={w.id} onSelect={() => router.push(`/wallet/${w.id}`)}>
                    <span className={w.id === walletId ? "font-semibold" : ""}>{w.name}</span>
                    <span className="ml-auto text-xs text-muted-foreground">{w.currency.toUpperCase()}</span>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => router.push("/dashboard")}>{t("wallet.page.allWallets")}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <div className="min-w-0 flex-[1_1_320px]">
              <TransactionSearch categories={categories} tags={tags} onSearch={onSearch} />
            </div>

            <div className="ml-auto flex items-center gap-2">
              <AIAssistant walletId={walletId} walletName={wallet.name} />
              <Button variant="outline" size="sm" onClick={() => router.push(`/wallet/${walletId}/metrics`)}>
                <BarChart3 className="mr-1.5 h-4 w-4" /> {t("wallet.page.metrics")}
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" className="h-9 w-9" aria-label={t("wallet.page.actions")}>
                    <MoreHorizontal className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuItem onSelect={() => setEditWalletOpen(true)}>{t("wallet.page.editWallet")}</DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={async () => {
                      try {
                        await exportWalletCsv(walletId);
                        toast.success(t("wallet.page.exportDone"));
                      } catch {
                        toast.error(t("wallet.page.exportFailed"));
                      }
                    }}
                  >
                    {t("wallet.page.exportCsv")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => router.push("/settings")}>{t("wallet.page.recurring")}</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="text-red-600 focus:text-red-700" onSelect={() => setDeleteWalletOpen(true)}>
                    {t("wallet.page.deleteWallet")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <UserMenu />
            </div>
          </div>
        </header>

        <main className="mx-auto flex max-w-[1360px] flex-col gap-4 px-4 pb-24 pt-5 sm:px-6 sm:pb-12">
          {/* Balance + last entry */}
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="text-xs text-muted-foreground">{t("wallet.page.balanceToday")}</div>
              <div className="font-mono text-3xl font-semibold tracking-tight tabular-nums">
                {formatCurrency(wallet.balance, wallet.currency)}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="text-right text-[13px] text-muted-foreground">
                {last ? (
                  <>
                    <Trans
                      i18nKey="wallet.page.lastEntry"
                      values={{ day: `${dayLabel(last, locale)}.${last.slice(0, 4)}` }}
                      components={{ b: <strong className="text-foreground" /> }}
                    />
                    <br />
                    <span className="text-xs">
                      {daysBetween(last, today) === 0
                        ? t("wallet.page.todayLower")
                        : t("wallet.page.daysAgo", { count: daysBetween(last, today) })}
                    </span>
                  </>
                ) : (
                  t("wallet.page.noEntriesYet")
                )}
              </div>
              {last && addDays(last, 1) <= today && (
                <Button variant="outline" className="border-foreground" onClick={() => goTo(addDays(last, 1))}>
                  {t("wallet.page.continueAfter")}
                </Button>
              )}
            </div>
          </div>

          {/* Entry */}
          {/* Phones use the Quick add screen (the round + button) instead. */}
          <section className="hidden flex-col gap-3 rounded-2xl border bg-white p-4 sm:flex sm:p-5">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="icon" aria-label={t("wallet.page.earlierDay")} onClick={() => goTo(addDays(selected, -1))}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <div className="flex h-9 items-center gap-2 rounded-lg bg-muted px-3 font-semibold">
                <CalendarDays className="h-4 w-4 text-muted-foreground" />
                <span>{weekdayShort(selected, locale)}</span>
                <label htmlFor="entry-date" className="sr-only">{t("wallet.page.dateInput")}</label>
                <input
                  id="entry-date"
                  value={dateText ?? `${selected.slice(8, 10)}.${selected.slice(5, 7)}.${selected.slice(0, 4)}`}
                  onChange={(e) => setDateText(e.target.value)}
                  onFocus={(e) => e.target.select()}
                  onBlur={commitTypedDate}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitTypedDate();
                      entryRef.current?.focus();
                    } else if (e.key === "Escape") setDateText(null);
                  }}
                  className="h-7 w-28 rounded-md border bg-white px-2 font-mono text-sm"
                />
              </div>
              <Button
                variant="outline"
                size="icon"
                aria-label={t("wallet.page.laterDay")}
                disabled={selected >= today}
                onClick={() => goTo(addDays(selected, 1))}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
              <Button variant="outline" size="sm" className="h-9" onClick={() => goTo(today)} disabled={selected === today}>
                {t("common.today")}
              </Button>
              <span className="ml-auto text-xs text-muted-foreground">
                <Trans i18nKey="wallet.page.dateHint" components={{ m: <span className="font-mono" /> }} />
              </span>
            </div>
            <QuickEntryLine
              ref={entryRef}
              draft={draft}
              onDraftChange={setDraft}
              categories={categories}
              tags={tags}
              rules={rules}
              currency={wallet.currency}
              expectBack={expectBack}
              onExpectBackChange={setExpectBack}
              linkLabel={linkTo ? linkTo.note : null}
              onCancelLink={() => {
                setLinkTo(null);
                setDraft("");
              }}
              saving={saving}
              onSave={save}
              onDetails={() => {
                setEditing(null);
                setDialogOpen(true);
              }}
            />
          </section>

          <div className="flex flex-wrap items-start gap-5">
            {/* Transactions */}
            <section className="min-w-0 flex-[999_1_600px] overflow-hidden rounded-2xl border bg-white">
              {searchActive ? (
                <div className="flex items-center gap-3 border-b px-4 py-3 sm:px-5">
                  <h2 className="text-base font-bold">{t("wallet.page.searchResults")}</h2>
                  <span className="text-xs text-muted-foreground">{t("wallet.page.searchResultsNote")}</span>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3 sm:px-5">
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-8 w-8"
                      aria-label={t("wallet.page.previousMonth")}
                      onClick={() => goTo(shiftMonth(range ? range.from : selected, -1))}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <h2 className="min-w-[150px] text-center text-base font-bold">{periodTitle}</h2>
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-8 w-8"
                      aria-label={t("wallet.page.nextMonth")}
                      disabled={!range && selected.slice(0, 7) >= today.slice(0, 7)}
                      onClick={() => goTo(shiftMonth(range ? range.from : selected, 1))}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                    <Popover open={rangeOpen} onOpenChange={setRangeOpen}>
                      <PopoverTrigger asChild>
                        <Button variant="outline" size="sm" className="h-8">
                          {t("wallet.page.customRange")} <ChevronDown className="ml-1 h-3.5 w-3.5" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent align="start" className="w-72">
                        <form
                          className="flex flex-col gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (rangeDraft.from && rangeDraft.to && rangeDraft.from <= rangeDraft.to) {
                              setRange({ ...rangeDraft });
                              setRangeOpen(false);
                            }
                          }}
                        >
                          <label className="text-xs font-medium" htmlFor="range-from">{t("wallet.page.from")}</label>
                          <input id="range-from" type="date" className="h-9 rounded-md border px-2" value={rangeDraft.from}
                            onChange={(e) => setRangeDraft((r) => ({ ...r, from: e.target.value }))} />
                          <label className="text-xs font-medium" htmlFor="range-to">{t("wallet.page.to")}</label>
                          <input id="range-to" type="date" className="h-9 rounded-md border px-2" value={rangeDraft.to}
                            onChange={(e) => setRangeDraft((r) => ({ ...r, to: e.target.value }))} />
                          <Button type="submit" size="sm" className="mt-1">{t("wallet.page.showRange")}</Button>
                        </form>
                      </PopoverContent>
                    </Popover>
                    {range && (
                      <Button variant="ghost" size="sm" className="h-8" onClick={() => setRange(null)}>
                        <X className="mr-1 h-3.5 w-3.5" /> {t("wallet.page.backToMonth")}
                      </Button>
                    )}
                    <div className="ml-auto flex gap-2">
                      <Button variant="outline" size="sm" className="h-8" onClick={() => setImportOpen(true)}>
                        <Upload className="mr-1.5 h-3.5 w-3.5" /> {t("wallet.page.importCsv")}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-8"
                        onClick={() => {
                          setEditingTransfer(null);
                          setEditTransferValues(null);
                          setTransferOpen(true);
                        }}
                      >
                        <ArrowLeftRight className="mr-1.5 h-3.5 w-3.5" /> {t("wallet.page.transfer")}
                      </Button>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 border-b">
                    <Stat label={t("common.income")} value={formatCurrency(income, wallet.currency)} className="text-green-700" />
                    <Stat
                      label={
                        <>
                          {t("common.expenses")}
                          <span className="hidden sm:inline">
                            {" · "}
                            {t("common.entries", { count: expenseCount })}
                          </span>
                        </>
                      }
                      value={formatCurrency(expenses, wallet.currency)}
                      className="text-red-700"
                    />
                    <Stat label={range ? t("wallet.page.netInRange") : <Trans i18nKey="wallet.page.netThisMonth" components={{ s: <span className="hidden sm:inline" /> }} />} value={formatCurrency(income + expenses, wallet.currency)} />
                  </div>
                </>
              )}

              {searchActive && searchResults.length === 0 && !searchLoading ? (
                <p className="px-5 py-10 text-center text-muted-foreground">{t("wallet.page.noSearchMatch")}</p>
              ) : (
                <DayGroupedList
                  transactions={searchActive ? searchResults : periodTxs}
                  mode={searchActive ? "results" : "period"}
                  from={periodFrom}
                  to={listTo}
                  selected={selected}
                  currency={wallet.currency}
                  highlightId={lastSavedId}
                  loadingTransferId={loadingTransferId}
                  onPickDay={goTo}
                  onEdit={(tx) => {
                    setEditing(tx);
                    setDialogOpen(true);
                  }}
                  onEditTransfer={editTransfer}
                  onDelete={remove}
                />
              )}
              {searchActive && (
                <div ref={sentinelRef} className="py-4 text-center text-xs text-muted-foreground">
                  {searchLoading ? t("wallet.page.loadingMore") : !searchCursor && searchResults.length > 0 ? t("wallet.page.noMore") : ""}
                </div>
              )}
            </section>

            {/* Side column */}
            <aside className="flex w-full flex-[1_1_300px] flex-col gap-3.5 lg:max-w-[340px]">
              <MonthCalendar
                month={selected}
                byDay={range ? {} : byDay}
                selected={selected}
                today={today}
                lastEntry={last}
                onPick={goTo}
              />

              <section className="flex flex-col gap-2.5 rounded-2xl border bg-white p-4">
                <div className="flex items-baseline justify-between">
                  <h2 className="font-semibold">{t("wallet.refunds.title")}</h2>
                  {refundTotal > 0 && (
                    <span className="font-mono text-xs text-orange-800">{formatCurrency(refundTotal, wallet.currency)}</span>
                  )}
                </div>
                {openRefunds.length === 0 && (
                  <p className="text-xs text-muted-foreground">{t("wallet.refunds.empty")}</p>
                )}
                {openRefunds.map((tx) => (
                  <div key={tx.id} className="flex flex-col gap-2 border-t pt-2.5">
                    <div className="flex justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium">{tx.note}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {tx.category?.name ?? t("common.uncategorized")} · {dayLabel(dayOf(tx), locale)} ·{" "}
                          {t("wallet.refunds.daysOpen", { count: daysBetween(dayOf(tx), today) })}
                          {Number(tx.refund_received) > 0 &&
                            ` · ${t("wallet.refunds.got", { amount: formatCurrency(Number(tx.refund_received), wallet.currency) })}`}
                        </div>
                      </div>
                      <span className="whitespace-nowrap font-mono text-[13px] font-semibold">
                        {formatCurrency(refundLeft(tx), wallet.currency)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" variant="outline" className="h-8 border-foreground" onClick={() => settleRefund(tx, "all")}>
                        {t("wallet.refunds.gotAll")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8"
                        onClick={() => {
                          setLinkTo(tx);
                          setDraft("+");
                          entryRef.current?.focus();
                        }}
                      >
                        {t("wallet.refunds.part")}
                      </Button>
                      <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" onClick={() => settleRefund(tx, "none")}>
                        {t("wallet.refunds.notComing")}
                      </Button>
                    </div>
                  </div>
                ))}
                {openRefunds.length > 0 && (
                  <p className="text-[11px] text-muted-foreground">
                    {t("wallet.refunds.gotAllHint", { day: dayLabel(selected, locale) })}
                  </p>
                )}
              </section>

              <section className="flex flex-col gap-1 rounded-2xl border bg-white p-4">
                <div className="flex items-baseline justify-between">
                  <h2 className="font-semibold">{t("wallet.needsUpdate.title")}</h2>
                  {uncategorized.length > 0 && (
                    <span className="text-xs text-muted-foreground">{t("wallet.needsUpdate.withoutCategory", { count: uncategorized.length })}</span>
                  )}
                </div>
                {uncategorized.length === 0 && <p className="text-xs text-muted-foreground">{t("wallet.needsUpdate.allDone")}</p>}
                {uncategorized.slice(0, 6).map((tx) => (
                  <button
                    key={tx.id}
                    type="button"
                    onClick={() => {
                      goTo(dayOf(tx));
                      setEditing(tx);
                      setDialogOpen(true);
                    }}
                    className="-mx-2 flex min-h-9 items-center gap-2 rounded-lg px-2 text-left text-[13px] hover:bg-muted/60"
                  >
                    <span className="min-w-0 flex-1 truncate">{tx.note} · {dayLabel(dayOf(tx), locale)}</span>
                    <span className="font-mono text-xs tabular-nums">{formatCurrency(tx.amount, wallet.currency)}</span>
                  </button>
                ))}
              </section>

              {!range && (
                <BudgetPanel
                  key={budgetPanelKey}
                  walletId={walletId}
                  month={month}
                  year={year}
                  currency={wallet.currency}
                  onManageClick={() => setBudgetDialogOpen(true)}
                />
              )}
              <SavingsGoalsPanel walletId={walletId} walletCurrency={wallet.currency} />
            </aside>
          </div>
        </main>

        {/* Phones: the thumb-friendly Quick add screen. */}
        <button
          type="button"
          aria-label={t("wallet.page.quickAdd")}
          onClick={() => setQuickAddOpen(true)}
          className="fixed bottom-[max(20px,env(safe-area-inset-bottom))] right-5 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-[#2F7D5B] text-white shadow-lg sm:hidden"
        >
          <Plus className="h-7 w-7" />
        </button>
      </div>

      <QuickAddSheet
        open={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
        walletId={walletId}
        walletName={wallet.name}
        currency={wallet.currency}
        categories={categories}
        rules={rules}
        onChanged={refreshAll}
      />
      <TransactionDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onClose={() => {
          setDialogOpen(false);
          setEditing(null);
          setKeepDialogOpen(false);
        }}
        onSaved={refreshAll}
        onCategoriesChanged={fetchCategories}
        onTagsChanged={fetchTags}
        transaction={editing}
        walletId={walletId}
        categories={categories}
        tags={tags}
        currency={wallet.currency}
        keepOpen={keepDialogOpen}
        onKeepOpenChange={setKeepDialogOpen}
        onCategoryChanged={setSimilarOffer}
        defaultDate={selected}
      />
      {similarOffer && (
        <ApplyToSimilarDialog
          open
          onOpenChange={(o) => { if (!o) setSimilarOffer(null); }}
          note={similarOffer.note}
          categoryId={similarOffer.categoryId}
          categoryName={similarOffer.categoryName}
          onApplied={refreshAll}
        />
      )}
      <CSVImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onClose={() => setImportOpen(false)}
        onImported={async () => {
          toast.success(t("wallet.page.importComplete"));
          await refreshAll();
          fetchCategories();
          fetchTags();
        }}
        walletId={walletId}
      />
      <BudgetManagementDialog
        open={budgetDialogOpen}
        onOpenChange={setBudgetDialogOpen}
        walletId={walletId}
        month={month}
        year={year}
        categories={categories}
        currency={wallet.currency}
        onChanged={() => setBudgetPanelKey((k) => k + 1)}
      />
      <WalletTransferDialog
        open={transferOpen}
        onOpenChange={setTransferOpen}
        onSaved={refreshAll}
        onDeleted={refreshAll}
        wallets={wallets}
        currentWalletId={walletId}
        editTransferRef={editingTransfer?.transfer_ref ?? null}
        editValues={editTransferValues}
      />
      <DeleteWalletDialog
        open={deleteWalletOpen}
        onOpenChange={setDeleteWalletOpen}
        walletId={wallet.id}
        walletName={wallet.name}
        onDeleted={() => router.push("/dashboard")}
      />
      <WalletDialog open={editWalletOpen} onOpenChange={setEditWalletOpen} wallet={wallet} onSaved={fetchWallet} />
    </ProtectedRoute>
  );
}

function searchUrl(walletId: string, query: string, filters: SearchFilters, cursor?: string | null): string {
  const p = new URLSearchParams();
  if (query) p.set("search", query);
  for (const [key, value] of Object.entries(filters)) if (value) p.set(key, value);
  if (cursor) p.set("cursor", cursor);
  return `wallets/${walletId}/transactions/search/?${p.toString()}`;
}

function cursorOf(nextUrl: string | null): string | null {
  if (!nextUrl) return null;
  try {
    return new URL(nextUrl).searchParams.get("cursor");
  } catch {
    return null;
  }
}
