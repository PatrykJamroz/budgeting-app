"use client";

/**
 * Phone screen for logging one expense after another with the thumb:
 * day chips, a keypad for the amount, an optional note with the places used
 * most often, and a grid of categories. The day stays after each save.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Delete, Loader2, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { useLocale } from "@/i18n/useLocale";
import { axiosInstance } from "@/api/axiosInstance";
import { Category, Currency, ImportRule, Transaction } from "@/models/wallets";
import { matchRule } from "@/lib/quickEntry";
import { formatCurrency } from "@/lib/currency";
import { addDays, dayLabel, formatDateForAPI, weekdayShort } from "@/lib/dates";
import { cn } from "@/lib/utils";

interface Props {
  open: boolean;
  onClose: () => void;
  walletId: string;
  walletName: string;
  currency: Currency;
  categories: Category[];
  rules: ImportRule[];
  /** Called after each save or undo, so the page behind can refresh. */
  onChanged: () => void;
}

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ",", "0", "del"] as const;
const GRID_SIZE = 7; // plus the "More" button makes two rows of four

/** "1234,5" -> "1 234,5" */
function displayAmount(raw: string): string {
  if (!raw) return "0,00";
  const [whole, frac] = raw.split(",");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return frac === undefined ? grouped : `${grouped},${frac}`;
}

export function QuickAddSheet({ open, onClose, walletId, walletName, currency, categories, rules, onChanged }: Props) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const today = formatDateForAPI(new Date());
  const [day, setDay] = useState(today);
  const [income, setIncome] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [pickedCat, setPickedCat] = useState<string | null>(null);
  const [expectBack, setExpectBack] = useState(false);
  const [showAllCats, setShowAllCats] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedCount, setSavedCount] = useState(0);
  // Shown at the top, so it never covers the keypad or the Save button.
  const [lastSaved, setLastSaved] = useState<{ id: string; text: string } | null>(null);
  const [recent, setRecent] = useState<Transaction[]>([]);
  const dateInputRef = useRef<HTMLInputElement>(null);

  // Fresh start each time it opens. The recent entries feed the place chips
  // and the category order.
  useEffect(() => {
    if (!open) return;
    setDay(today);
    setIncome(false);
    setAmount("");
    setNote("");
    setPickedCat(null);
    setExpectBack(false);
    setShowAllCats(false);
    setSavedCount(0);
    setLastSaved(null);
    axiosInstance
      .get<Transaction[]>(`wallets/${walletId}/transactions/?date_from=${addDays(today, -90)}&date_to=${today}`)
      .then((r) => setRecent(r.data))
      .catch((error) => console.error("Failed to load recent entries:", error));
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, walletId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  // Entries of the current kind (expense or income), without transfers and refunds.
  const sameKind = useMemo(
    () =>
      recent.filter(
        (tx) => !tx.transfer_ref && !tx.note.startsWith("Refund:") && Number(tx.amount) > 0 === income
      ),
    [recent, income]
  );

  const places = useMemo(() => {
    const byNote = new Map<string, { label: string; count: number; cats: Map<string, number> }>();
    for (const tx of sameKind) {
      const label = tx.note.trim();
      if (!label || label === "Expense" || label === "Income") continue;
      const key = label.toLowerCase();
      const entry = byNote.get(key) ?? { label, count: 0, cats: new Map() };
      entry.count += 1;
      if (tx.category) entry.cats.set(tx.category.id, (entry.cats.get(tx.category.id) ?? 0) + 1);
      byNote.set(key, entry);
    }
    return [...byNote.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 8)
      .map((p) => ({
        label: p.label,
        categoryId: [...p.cats.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      }));
  }, [sameKind]);

  const orderedCats = useMemo(() => {
    const uses = new Map<string, number>();
    for (const tx of sameKind) if (tx.category) uses.set(tx.category.id, (uses.get(tx.category.id) ?? 0) + 1);
    return categories
      .filter((c) => c.is_visible && !c.is_archived)
      .sort((a, b) => (uses.get(b.id) ?? 0) - (uses.get(a.id) ?? 0) || a.name.localeCompare(b.name));
  }, [categories, sameKind]);

  const ruleCat = note.trim() ? matchRule(note, rules) : null;
  const categoryId = pickedCat ?? ruleCat;
  const category = categories.find((c) => c.id === categoryId) ?? null;

  // Keep the chosen category in view even when it is not in the first rows.
  let gridCats = showAllCats ? orderedCats : orderedCats.slice(0, GRID_SIZE);
  if (!showAllCats && category && !gridCats.some((c) => c.id === category.id)) {
    gridCats = [...gridCats.slice(0, GRID_SIZE - 1), category];
  }

  const days = [0, -1, -2, -3, -4].map((n) => addDays(today, n));
  const pickedOther = !days.includes(day);
  const value = amount ? Number(amount.replace(",", ".")) : 0;
  const canSave = value > 0 && !saving;

  async function undoLast() {
    if (!lastSaved) return;
    const { id } = lastSaved;
    setLastSaved(null);
    try {
      await axiosInstance.delete(`transactions/${id}/`);
      setSavedCount((n) => Math.max(0, n - 1));
      onChanged();
    } catch (error) {
      console.error("Failed to undo:", error);
      toast.error(t("wallet.quickAdd.undoFailed"));
    }
  }

  function press(key: (typeof KEYS)[number]) {
    setLastSaved(null);
    setAmount((a) => {
      if (key === "del") return a.slice(0, -1);
      if (key === ",") return a.includes(",") ? a : (a || "0") + ",";
      if (a.includes(",") && a.split(",")[1].length >= 2) return a;
      if (!a.includes(",") && a.replace(/^0$/, "").length >= 7) return a;
      return a === "0" ? key : a + key;
    });
  }

  function dayChipLabel(d: string): { top: string; sub: string } {
    if (d === today) return { top: t("common.today"), sub: `${d.slice(8, 10)}.${d.slice(5, 7)}` };
    if (d === addDays(today, -1)) return { top: t("common.yesterday"), sub: `${d.slice(8, 10)}.${d.slice(5, 7)}` };
    const [dow, dm] = dayLabel(d, locale).split(" ");
    return { top: dow, sub: dm };
  }

  async function save() {
    if (!canSave) return;
    setSaving(true);
    const signed = income ? value : -value;
    const back = !income && expectBack;
    try {
      const created = (
        await axiosInstance.post<Transaction>(`wallets/${walletId}/transactions/`, {
          note: (note.trim() || (income ? "Income" : "Expense")).slice(0, 100),
          amount: signed.toFixed(2),
          currency,
          date: day,
          category_id: categoryId,
          tag_ids: [],
          refund_expected: back ? value.toFixed(2) : "0",
        })
      ).data;
      setAmount("");
      setNote("");
      setPickedCat(null);
      setExpectBack(false);
      setSavedCount((n) => n + 1);
      setLastSaved({
        id: created.id,
        text: t("wallet.quickAdd.savedBanner", {
          amount: formatCurrency(signed, currency),
          category: category?.name ?? t("common.uncategorized"),
          day: dayLabel(day, locale),
        }),
      });
      onChanged();
    } catch (error) {
      console.error("Failed to save:", error);
      toast.error(t("wallet.quickAdd.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("wallet.page.quickAdd")}
      className="fixed inset-0 z-50 bg-[#F5F4EF] text-foreground"
    >
      <div className="mx-auto flex h-[100dvh] max-w-md flex-col gap-3 px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-[max(12px,env(safe-area-inset-top))]">
        {/* Header */}
        <div className="flex h-10 shrink-0 items-center justify-between">
          <button type="button" aria-label={t("common.close")} onClick={onClose} className="flex h-10 w-10 items-center justify-center rounded-lg">
            <X className="h-6 w-6" />
          </button>
          <div className="flex rounded-[10px] bg-[#E9E7E0] p-[3px]" role="group" aria-label={t("wallet.quickAdd.kind")}>
            {[false, true].map((isIncome) => (
              <button
                key={String(isIncome)}
                type="button"
                aria-pressed={income === isIncome}
                onClick={() => {
                  setIncome(isIncome);
                  setPickedCat(null);
                }}
                className={cn(
                  "h-[34px] rounded-lg px-3.5 text-[13px] font-semibold",
                  income === isIncome ? "bg-white text-foreground shadow-sm" : "text-muted-foreground"
                )}
              >
                {isIncome ? t("common.income") : t("common.expense")}
              </button>
            ))}
          </div>
          <div className="w-16 whitespace-nowrap text-right text-xs text-muted-foreground">{savedCount ? t("wallet.quickAdd.savedCount", { count: savedCount }) : ""}</div>
        </div>

        {lastSaved && (
          <div role="status" className="flex shrink-0 items-center gap-3 rounded-xl bg-foreground px-3.5 py-2.5 text-[13px] text-[#F5F4EF]">
            <span className="flex-1">{lastSaved.text}</span>
            <button type="button" onClick={undoLast} className="font-semibold text-[#9FD3B6]">{t("common.undo")}</button>
          </div>
        )}

        {/* Days */}
        <div className="-mx-4 flex shrink-0 gap-1.5 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {days.map((d) => {
            const { top, sub } = dayChipLabel(d);
            return <DayChip key={d} on={d === day} top={top} sub={sub} onClick={() => setDay(d)} />;
          })}
          <DayChip
            on={pickedOther}
            top={pickedOther ? weekdayShort(day, locale) : t("wallet.quickAdd.pick")}
            sub={pickedOther ? `${day.slice(8, 10)}.${day.slice(5, 7)}` : t("wallet.quickAdd.pickSub")}
            onClick={() => {
              const input = dateInputRef.current;
              if (!input) return;
              if (typeof input.showPicker === "function") input.showPicker();
              else input.click();
            }}
          />
          <input
            ref={dateInputRef}
            type="date"
            aria-label={t("wallet.quickAdd.pickDate")}
            max={today}
            value={day}
            onChange={(e) => e.target.value && setDay(e.target.value > today ? today : e.target.value)}
            className="pointer-events-none absolute h-0 w-0 opacity-0"
            tabIndex={-1}
          />
        </div>

        {/* Amount */}
        <div className="shrink-0 py-1 text-center">
          <div
            aria-live="polite"
            className={cn(
              "font-mono text-[44px] font-semibold leading-tight tracking-tight tabular-nums",
              !amount ? "text-[#B8B5AB]" : income ? "text-green-700" : "text-foreground"
            )}
          >
            {income ? "+" : "−"}
            {displayAmount(amount)}
            <span className="ml-2 text-xl">{currency.toUpperCase()}</span>
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {day === today || day === addDays(today, -1)
              ? t("wallet.quickAdd.dayWithDate", { day: dayChipLabel(day).top, date: dayChipLabel(day).sub })
              : dayLabel(day, locale)}{" "}
            · {walletName}
          </div>
        </div>

        {/* Note and places */}
        <div className="flex shrink-0 flex-col gap-1.5">
          <div className="flex gap-1.5">
            <label htmlFor="quick-add-note" className="sr-only">{t("wallet.quickAdd.noteLabel")}</label>
            <input
              id="quick-add-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t("wallet.quickAdd.notePlaceholder")}
              autoComplete="off"
              enterKeyHint="done"
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
              className="h-11 min-w-0 flex-1 rounded-[10px] border bg-white px-3 text-[15px]"
            />
            {!income && (
              <button
                type="button"
                aria-pressed={expectBack}
                onClick={() => setExpectBack((v) => !v)}
                className={cn(
                  "flex h-11 shrink-0 items-center gap-1.5 rounded-[10px] border px-3 text-xs font-semibold",
                  expectBack ? "border-orange-800 bg-orange-100 text-orange-800" : "bg-white text-muted-foreground"
                )}
              >
                <Undo2 className="h-4 w-4" /> {t("wallet.quickAdd.back")}
              </button>
            )}
          </div>
          {places.length > 0 && (
            <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {places.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setNote(p.label);
                    setPickedCat(p.categoryId);
                  }}
                  className="h-[30px] shrink-0 whitespace-nowrap rounded-full border bg-white px-3 text-[13px]"
                >
                  {p.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Categories */}
        <div className={cn("grid shrink-0 grid-cols-4 gap-1.5", showAllCats && "max-h-[40dvh] overflow-y-auto")}>
          {gridCats.map((c) => {
            const on = c.id === categoryId;
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={on}
                onClick={() => setPickedCat(on ? null : c.id)}
                className={cn(
                  "flex h-[52px] flex-col items-center justify-center gap-1 rounded-[10px] px-1 text-xs font-medium",
                  on ? "border-2 border-foreground bg-[#F0EEE7]" : "border bg-white"
                )}
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: c.color }} />
                <span className="w-full truncate text-center">{c.name}</span>
              </button>
            );
          })}
          {orderedCats.length > GRID_SIZE && (
            <button
              type="button"
              onClick={() => setShowAllCats((v) => !v)}
              className="flex h-[52px] items-center justify-center rounded-[10px] border border-dashed bg-white text-xs font-medium text-muted-foreground"
            >
              {showAllCats ? t("wallet.quickAdd.less") : t("wallet.quickAdd.more", { count: orderedCats.length - GRID_SIZE })}
            </button>
          )}
        </div>
        {!pickedCat && ruleCat && category && (
          <p className="-mt-1 shrink-0 text-center text-[11px] text-muted-foreground">
            {t("wallet.quickAdd.fromRule", { category: category.name, note: note.trim() })}
          </p>
        )}

        {/* Keypad */}
        <div className="mt-auto grid shrink-0 grid-cols-3 gap-1.5">
          {KEYS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => press(k)}
              aria-label={k === "del" ? t("wallet.quickAdd.deleteDigit") : k === "," ? t("wallet.quickAdd.decimalComma") : k}
              className="flex h-[50px] items-center justify-center rounded-[10px] bg-white font-mono text-[22px] font-medium active:bg-[#E9E7E0]"
            >
              {k === "del" ? <Delete className="h-6 w-6" /> : k}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={!canSave}
          onClick={save}
          className={cn(
            "flex h-[54px] shrink-0 items-center justify-center gap-2 rounded-xl text-base font-semibold",
            canSave || saving ? "bg-[#2F7D5B] text-white" : "bg-[#E4E2DA] text-[#8A877E]"
          )}
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {t("wallet.quickAdd.saveNext")}
        </button>
      </div>
    </div>
  );
}

function DayChip({ on, top, sub, onClick }: { on: boolean; top: string; sub: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "flex h-12 min-w-16 shrink-0 flex-col items-center justify-center rounded-[10px] border px-2.5 text-[13px]",
        on ? "border-foreground bg-foreground text-white" : "bg-white"
      )}
    >
      <span className="font-semibold">{top}</span>
      <span className="text-[11px] opacity-75">{sub}</span>
    </button>
  );
}
