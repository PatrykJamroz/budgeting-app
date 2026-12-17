"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, CalendarDays, ChevronLeft, ChevronRight, Loader2, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { axiosInstance } from "@/api/axiosInstance";
import ProtectedRoute from "@/components/ProtectedRoute";
import { UserMenu } from "@/components/UserMenu";
import { Button } from "@/components/ui/button";
import { CatchUpEntryLine } from "@/components/CatchUpEntryLine";
import { TransactionDialog, CategoryChange } from "@/components/TransactionDialog";
import { ApplyToSimilarDialog } from "@/components/ApplyToSimilarDialog";
import { Category, ImportRule, Tag, Transaction, Wallet } from "@/models/wallets";
import { ParsedEntry } from "@/lib/quickEntry";
import { formatCurrency } from "@/lib/currency";
import { formatDateForAPI } from "@/lib/dates";
import { cn } from "@/lib/utils";

// Dates are plain "YYYY-MM-DD" strings. The API stores a transaction's date
// as midnight UTC, so its first 10 characters are the day.
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function addDays(day: string, n: number): string {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function dayOf(tx: Transaction): string {
  return tx.date.slice(0, 10);
}
function dayLabel(day: string): string {
  return `${DOW[new Date(day + "T00:00:00Z").getUTCDay()]} ${day.slice(8, 10)}.${day.slice(5, 7)}`;
}
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);
}
function monthStart(day: string, back: number): string {
  const d = new Date(day.slice(0, 7) + "-01T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() - back);
  return d.toISOString().slice(0, 10);
}
function monthEnd(day: string): string {
  const d = new Date(day.slice(0, 7) + "-01T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return d.toISOString().slice(0, 10);
}
/** "14.11", "14.11.26" or "14.11.2026" -> "2026-11-14", else null. */
function parseTypedDate(text: string, fallbackYear: string): string | null {
  const m = text.trim().match(/^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2}|\d{4}))?$/);
  if (!m) return null;
  const year = m[3] ? (m[3].length === 2 ? "20" + m[3] : m[3]) : fallbackYear;
  const iso = `${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  const check = new Date(iso + "T00:00:00Z");
  return !isNaN(check.getTime()) && check.toISOString().slice(0, 10) === iso ? iso : null;
}
function money(n: number | string): number {
  return Number(n) || 0;
}
function refundLeft(tx: Transaction): number {
  return Math.round((money(tx.refund_expected) - money(tx.refund_received)) * 100) / 100;
}

export default function CatchUpPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const walletId = params.id;
  const today = formatDateForAPI(new Date());

  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [rules, setRules] = useState<ImportRule[]>([]);
  const [windowTxs, setWindowTxs] = useState<Transaction[]>([]);
  const [openRefunds, setOpenRefunds] = useState<Transaction[]>([]);
  const [uncategorized, setUncategorized] = useState<Transaction[]>([]);
  const [loadError, setLoadError] = useState(false);

  const [selected, setSelected] = useState<string | null>(null);
  const [dateText, setDateText] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [expectBack, setExpectBack] = useState(false);
  const [linkTo, setLinkTo] = useState<Transaction | null>(null);
  const [saving, setSaving] = useState(false);
  const [lastSavedId, setLastSavedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [similarOffer, setSimilarOffer] = useState<CategoryChange | null>(null);
  const entryRef = useRef<HTMLInputElement>(null);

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

  const windowFrom = selected ? monthStart(selected, 2) : null;
  const windowTo = selected ? monthEnd(selected) : null;
  const fetchWindow = useCallback(async () => {
    if (!windowFrom || !windowTo) return;
    const res = await axiosInstance.get<Transaction[]>(
      `wallets/${walletId}/transactions/?date_from=${windowFrom}&date_to=${windowTo}`
    );
    setWindowTxs(res.data);
  }, [walletId, windowFrom, windowTo]);

  // First load: everything the screen needs, then open on the day after the last entry.
  useEffect(() => {
    (async () => {
      try {
        const [w] = await Promise.all([
          fetchWallet(),
          fetchCategories(),
          fetchTags(),
          axiosInstance.get<ImportRule[]>("wallets/import-rules/").then((r) => setRules(r.data)),
          fetchWorkLists(),
        ]);
        const start = w.last_transaction_date ? addDays(w.last_transaction_date, 1) : today;
        setSelected(start > today ? today : start);
      } catch (error) {
        console.error("Failed to load the catch-up screen:", error);
        setLoadError(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletId]);

  useEffect(() => {
    fetchWindow().catch((error) => console.error("Failed to load transactions:", error));
  }, [fetchWindow]);

  async function refreshAfterChange() {
    await Promise.all([fetchWindow(), fetchWorkLists(), fetchWallet()]).catch((error) =>
      console.error("Failed to refresh:", error)
    );
  }

  const byDay = useMemo(() => {
    const map: Record<string, Transaction[]> = {};
    for (const tx of windowTxs) (map[dayOf(tx)] ??= []).push(tx);
    return map;
  }, [windowTxs]);

  function goTo(day: string) {
    setSelected(day > today ? today : day);
    setDateText(null);
  }

  function commitTypedDate() {
    if (dateText === null || !selected) return;
    const parsed = parseTypedDate(dateText, selected.slice(0, 4));
    if (parsed) goTo(parsed);
    else setDateText(null);
  }

  async function tagIdsFor(names: string[]): Promise<string[]> {
    const ids: string[] = [];
    let created = false;
    for (const name of names) {
      const found = tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
      if (found) {
        ids.push(found.id);
      } else {
        const res = await axiosInstance.post<Tag>("wallets/tags/", { name });
        ids.push(res.data.id);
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
      const note =
        parsed.note || (link ? `Refund: ${link.note}` : amount > 0 ? "Income" : "Expense");
      const res = await axiosInstance.post<Transaction>(`wallets/${walletId}/transactions/`, {
        note: note.slice(0, 100),
        amount: amount.toFixed(2),
        currency: wallet.currency,
        date: selected,
        category_id: parsed.categoryId ?? (link ? link.category?.id ?? null : null),
        tag_ids: await tagIdsFor(parsed.tagNames),
        refund_expected: back ? Math.abs(amount).toFixed(2) : "0",
      });
      const created = res.data;

      let previousReceived: string | null = null;
      if (link) {
        previousReceived = link.refund_received;
        const received = Math.min(money(link.refund_expected), money(link.refund_received) + amount);
        await axiosInstance.patch(`transactions/${link.id}/`, { refund_received: received.toFixed(2) });
      }

      setDraft("");
      setExpectBack(false);
      setLinkTo(null);
      setLastSavedId(created.id);
      await refreshAfterChange();
      entryRef.current?.focus();

      toast.success(
        link
          ? `Logged ${formatCurrency(amount, wallet.currency)} back for ${link.note}.`
          : `Saved ${formatCurrency(amount, wallet.currency)} on ${dayLabel(selected)}.`,
        {
          action: {
            label: "Undo",
            onClick: async () => {
              await axiosInstance.delete(`wallets/${walletId}/transactions/${created.id}/`);
              if (link && previousReceived !== null) {
                await axiosInstance.patch(`transactions/${link.id}/`, { refund_received: previousReceived });
              }
              await refreshAfterChange();
            },
          },
        }
      );
    } catch (error) {
      console.error("Failed to save:", error);
      toast.error("Could not save. Check the amount and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(tx: Transaction) {
    try {
      await axiosInstance.delete(`wallets/${walletId}/transactions/${tx.id}/`);
      await refreshAfterChange();
      toast(`Deleted ${tx.note}.`, {
        action: {
          label: "Undo",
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
            await refreshAfterChange();
          },
        },
      });
    } catch (error) {
      console.error("Failed to delete:", error);
      toast.error("Could not delete the transaction.");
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
        toast.success(`Logged ${formatCurrency(left, wallet.currency)} back on ${dayLabel(selected)}.`);
      } else {
        await axiosInstance.patch(`transactions/${tx.id}/`, { refund_expected: tx.refund_received });
        toast(`Closed ${tx.note}. No money is expected back.`);
      }
      await refreshAfterChange();
    } catch (error) {
      console.error("Failed to update the refund:", error);
      toast.error("Could not update the refund.");
    }
  }

  function startPartRefund(tx: Transaction) {
    setLinkTo(tx);
    setDraft("+");
    entryRef.current?.focus();
  }

  if (loadError) {
    return (
      <ProtectedRoute>
        <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#F5F4EF]">
          <p className="text-sm text-muted-foreground">Could not load this wallet.</p>
          <Button variant="outline" onClick={() => window.location.reload()}>Try again</Button>
        </div>
      </ProtectedRoute>
    );
  }

  if (!wallet || !selected) {
    return (
      <ProtectedRoute>
        <div className="flex min-h-screen items-center justify-center bg-[#F5F4EF]">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      </ProtectedRoute>
    );
  }

  const last = wallet.last_transaction_date;
  const months = [2, 1, 0].map((back) => monthStart(selected, back));
  const weekDays = [0, 1, 2, 3, 4].map((n) => addDays(selected, -n));
  const refundTotal = openRefunds.reduce((sum, tx) => sum + refundLeft(tx), 0);

  return (
    <ProtectedRoute>
      <div className="min-h-screen bg-[#F5F4EF] text-sm text-foreground">
        <div className="mx-auto flex max-w-[1360px] flex-col gap-5 px-4 pb-12 pt-5 sm:px-6">
          {/* Header */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Button variant="ghost" size="sm" onClick={() => router.push(`/wallet/${walletId}`)}>
                <ArrowLeft className="mr-1 h-4 w-4" /> {wallet.name}
              </Button>
              <h1 className="text-xl font-bold tracking-tight">Catch up on expenses</h1>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="text-right text-[13px] text-muted-foreground">
                {last ? (
                  <>
                    Last entry <strong className="text-foreground">{dayLabel(last)}.{last.slice(0, 4)}</strong>
                    <br />
                    <span className="text-xs">
                      {daysBetween(last, today) === 0 ? "today" : `${daysBetween(last, today)} days ago`}
                    </span>
                  </>
                ) : (
                  "No entries yet"
                )}
              </div>
              {last && (
                <Button variant="outline" onClick={() => goTo(addDays(last, 1))} disabled={addDays(last, 1) > today}>
                  Continue after it →
                </Button>
              )}
              <UserMenu />
            </div>
          </div>

          <div className="flex flex-wrap items-start gap-5">
            {/* Calendars */}
            <div className="flex max-w-[320px] flex-[1_1_290px] flex-col gap-3.5">
              {months.map((m) => (
                <MonthCalendar
                  key={m}
                  monthFirst={m}
                  byDay={byDay}
                  selected={selected}
                  today={today}
                  last={last}
                  currency={wallet.currency}
                  onPick={goTo}
                />
              ))}
              <div className="flex flex-wrap items-center gap-3 px-1 text-[11px] text-muted-foreground">
                <Legend className="border bg-white" label="no entries" />
                <Legend className="bg-[#CFE4D7]" label="1–2" />
                <Legend className="bg-[#8FC2A6]" label="3+" />
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-3.5 bg-foreground" /> last entry
                </span>
              </div>
            </div>

            {/* Entry + days */}
            <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-3.5">
              <div className="flex flex-col gap-3 rounded-2xl border bg-white p-4 sm:p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="icon" aria-label="Earlier day" onClick={() => goTo(addDays(selected, -1))}>
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <div className="flex h-9 items-center gap-2 rounded-lg bg-muted px-3 font-semibold">
                    <CalendarDays className="h-4 w-4 text-muted-foreground" />
                    <span>{dayLabel(selected).slice(0, 3)}</span>
                    <label htmlFor="catchup-date" className="sr-only">Date, as day.month</label>
                    <input
                      id="catchup-date"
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
                    aria-label="Later day"
                    disabled={selected >= today}
                    onClick={() => goTo(addDays(selected, 1))}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                  <span className="ml-auto text-xs text-muted-foreground">
                    Type a date like <span className="font-mono">14.11</span> to jump. The date stays after each save.
                  </span>
                </div>

                <CatchUpEntryLine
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
                />
              </div>

              <div className="overflow-hidden rounded-2xl border bg-white">
                {weekDays.map((day, i) => {
                  const rows = [...(byDay[day] ?? [])].reverse();
                  const total = rows.reduce((s, tx) => s + money(tx.amount), 0);
                  return (
                    <div key={day} className="border-b last:border-b-0">
                      <button
                        type="button"
                        onClick={() => goTo(day)}
                        className={cn(
                          "flex w-full items-center gap-3 px-4 py-3 text-left sm:px-5",
                          i === 0 ? "bg-[#F7F6F1]" : "bg-white hover:bg-muted/40",
                          !rows.length && i !== 0 && "text-muted-foreground"
                        )}
                      >
                        <span className="font-semibold">{i === 0 ? "Logging · " : ""}{dayLabel(day)}</span>
                        <span className="text-xs text-muted-foreground">
                          {rows.length ? `${rows.length} ${rows.length === 1 ? "entry" : "entries"}` : "no entries"}
                        </span>
                        {rows.length > 0 && (
                          <span className="ml-auto font-mono font-semibold tabular-nums">
                            {formatCurrency(total, wallet.currency)}
                          </span>
                        )}
                      </button>
                      {rows.map((tx) => (
                        <TxRow
                          key={tx.id}
                          tx={tx}
                          currency={wallet.currency}
                          highlight={tx.id === lastSavedId}
                          onEdit={() => setEditing(tx)}
                          onDelete={() => remove(tx)}
                        />
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Work lists */}
            <div className="flex max-w-[320px] flex-[1_1_280px] flex-col gap-3.5">
              <section className="flex flex-col gap-2.5 rounded-2xl border bg-white p-4">
                <div className="flex items-baseline justify-between">
                  <h2 className="font-semibold">Waiting for money back</h2>
                  {refundTotal > 0 && (
                    <span className="font-mono text-xs text-orange-800">{formatCurrency(refundTotal, wallet.currency)}</span>
                  )}
                </div>
                {openRefunds.length === 0 && (
                  <p className="text-xs text-muted-foreground">Nothing open. Press “Expect money back” or type ! in an entry to flag it.</p>
                )}
                {openRefunds.map((tx) => (
                  <div key={tx.id} className="flex flex-col gap-2 border-t pt-2.5">
                    <div className="flex justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium">{tx.note}</div>
                        <div className="text-[11px] text-muted-foreground">
                          {tx.category?.name ?? "Uncategorized"} · {dayLabel(dayOf(tx))} · {daysBetween(dayOf(tx), today)} days open
                          {money(tx.refund_received) > 0 && ` · got ${formatCurrency(money(tx.refund_received), wallet.currency)}`}
                        </div>
                      </div>
                      <span className="whitespace-nowrap font-mono text-[13px] font-semibold">
                        {formatCurrency(refundLeft(tx), wallet.currency)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" variant="outline" className="h-8 border-foreground" onClick={() => settleRefund(tx, "all")}>
                        Got it all back
                      </Button>
                      <Button size="sm" variant="outline" className="h-8" onClick={() => startPartRefund(tx)}>
                        Part of it
                      </Button>
                      <Button size="sm" variant="ghost" className="h-8 text-muted-foreground" onClick={() => settleRefund(tx, "none")}>
                        Not coming
                      </Button>
                    </div>
                  </div>
                ))}
                {openRefunds.length > 0 && (
                  <p className="text-[11px] text-muted-foreground">
                    “Got it all back” logs the money as income on {dayLabel(selected)}, in the same category.
                  </p>
                )}
              </section>

              <section className="flex flex-col gap-1.5 rounded-2xl border bg-white p-4">
                <h2 className="font-semibold">Needs an update</h2>
                {uncategorized.length === 0 && (
                  <p className="text-xs text-muted-foreground">All entries have a category.</p>
                )}
                {uncategorized.slice(0, 8).map((tx) => (
                  <button
                    key={tx.id}
                    type="button"
                    onClick={() => {
                      goTo(dayOf(tx));
                      setEditing(tx);
                    }}
                    className="-mx-2 flex min-h-10 w-[calc(100%+1rem)] items-center gap-2.5 rounded-lg px-2 text-left text-[13px] hover:bg-muted/60"
                  >
                    <span className="w-[72px] shrink-0 text-[11px] font-semibold text-muted-foreground">No category</span>
                    <span className="min-w-0 flex-1 truncate">{tx.note} · {dayLabel(dayOf(tx))}</span>
                    <span className="font-mono text-xs tabular-nums">{formatCurrency(tx.amount, wallet.currency)}</span>
                  </button>
                ))}
                {uncategorized.length > 8 && (
                  <p className="text-[11px] text-muted-foreground">and {uncategorized.length - 8} more</p>
                )}
              </section>

              <section className="flex flex-col gap-1.5 rounded-2xl bg-[#EAF2EC] p-4">
                <h2 className="font-semibold">Have a bank export?</h2>
                <p className="text-[13px] leading-relaxed text-[#33433A]">
                  Import the CSV from the day after your last entry. Duplicates are skipped and your rules fill in the categories.
                </p>
                <button
                  type="button"
                  onClick={() => router.push(`/wallet/${walletId}?import=1`)}
                  className="mt-0.5 text-left text-[13px] font-semibold text-emerald-800 hover:underline"
                >
                  Import a bank export →
                </button>
              </section>
            </div>
          </div>
        </div>

        <TransactionDialog
          open={editing !== null}
          onOpenChange={(open) => { if (!open) setEditing(null); }}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await refreshAfterChange();
          }}
          onCategoriesChanged={fetchCategories}
          onTagsChanged={fetchTags}
          transaction={editing}
          walletId={walletId}
          categories={categories}
          tags={tags}
          currency={wallet.currency}
          keepOpen={false}
          onKeepOpenChange={() => {}}
          onCategoryChanged={setSimilarOffer}
        />
        {similarOffer && (
          <ApplyToSimilarDialog
            open
            onOpenChange={(o) => { if (!o) setSimilarOffer(null); }}
            note={similarOffer.note}
            categoryId={similarOffer.categoryId}
            categoryName={similarOffer.categoryName}
            onApplied={refreshAfterChange}
          />
        )}
      </div>
    </ProtectedRoute>
  );
}

function Legend({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("h-2.5 w-2.5 rounded-[3px]", className)} />
      {label}
    </span>
  );
}

function MonthCalendar({
  monthFirst, byDay, selected, today, last, currency, onPick,
}: {
  monthFirst: string;
  byDay: Record<string, Transaction[]>;
  selected: string;
  today: string;
  last: string | null;
  currency: Wallet["currency"];
  onPick: (day: string) => void;
}) {
  const first = new Date(monthFirst + "T00:00:00Z");
  const offset = (first.getUTCDay() + 6) % 7; // Monday first
  const end = monthEnd(monthFirst);
  const days: string[] = [];
  for (let d = monthFirst; d <= end; d = addDays(d, 1)) days.push(d);
  const spent = days.reduce(
    (sum, d) => sum + (byDay[d] ?? []).reduce((s, tx) => s + Math.min(0, money(tx.amount)), 0),
    0
  );

  return (
    <div className="rounded-2xl border bg-white p-3.5">
      <div className="mb-2.5 flex items-baseline justify-between">
        <div className="font-semibold">{MONTHS[first.getUTCMonth()]} {first.getUTCFullYear()}</div>
        <div className="font-mono text-xs text-muted-foreground">{formatCurrency(spent, currency)}</div>
      </div>
      <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[11px] text-muted-foreground">
        {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <div key={i}>{d}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: offset }, (_, i) => <div key={`b${i}`} />)}
        {days.map((day) => {
          const n = (byDay[day] ?? []).length;
          const future = day > today;
          return (
            <button
              key={day}
              type="button"
              disabled={future}
              onClick={() => onPick(day)}
              aria-label={`${dayLabel(day)}, ${n} entries${day === last ? ", last entry" : ""}`}
              aria-current={day === selected ? "date" : undefined}
              className={cn(
                "relative h-[34px] rounded-lg text-xs font-medium",
                future && "border border-dashed text-muted-foreground/40",
                !future && n === 0 && "border bg-white hover:bg-muted/50",
                !future && n > 0 && n < 3 && "bg-[#CFE4D7]",
                !future && n >= 3 && "bg-[#8FC2A6]",
                day === selected && "font-bold ring-2 ring-foreground"
              )}
            >
              {Number(day.slice(8, 10))}
              {day === last && <span className="absolute bottom-1 left-1/2 h-0.5 w-3.5 -translate-x-1/2 bg-foreground" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function TxRow({
  tx, currency, highlight, onEdit, onDelete,
}: {
  tx: Transaction;
  currency: Wallet["currency"];
  highlight: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const left = refundLeft(tx);
  const amount = money(tx.amount);
  return (
    <div className="flex min-h-[38px] flex-wrap items-center gap-3 py-1 pl-7 pr-3 sm:pl-8">
      <span className={cn("inline-flex w-[120px] shrink-0 items-center gap-1.5 text-xs", tx.category ? "text-foreground/75" : "text-orange-800")}>
        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: tx.category?.color ?? "#B8B5AB" }} />
        {tx.category?.name ?? "Uncategorized"}
      </span>
      <button type="button" onClick={onEdit} className="flex min-w-[120px] flex-1 items-center gap-1.5 overflow-hidden text-left hover:underline">
        <span className="truncate">{tx.note}</span>
        {tx.tags.map((t) => (
          <span key={t.id} className="whitespace-nowrap text-xs text-blue-700">#{t.name}</span>
        ))}
        {left > 0 && (
          <span className="whitespace-nowrap rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-semibold text-orange-800">
            <Undo2 className="mr-1 inline h-3 w-3 align-[-2px]" />{formatCurrency(left, currency)} to come back
          </span>
        )}
      </button>
      <span
        className={cn(
          "font-mono text-[13px] font-semibold tabular-nums",
          amount > 0 && "text-green-700",
          highlight && "rounded bg-yellow-100 px-1"
        )}
      >
        {formatCurrency(amount, currency)}
      </span>
      <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground" aria-label={`Delete ${tx.note}`} onClick={onDelete}>
        <X className="h-4 w-4" />
      </Button>
    </div>
  );
}
