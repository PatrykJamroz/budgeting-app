"use client";

import { forwardRef, KeyboardEvent, useMemo, useState } from "react";
import { Undo2 } from "lucide-react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Category, Currency, ImportRule, Tag } from "@/models/wallets";
import { applySuggestion, ParsedEntry, parseEntry, suggestionsFor } from "@/lib/quickEntry";
import { formatCurrency } from "@/lib/currency";
import { cn } from "@/lib/utils";

interface Props {
  draft: string;
  onDraftChange: (value: string) => void;
  categories: Category[];
  tags: Tag[];
  rules: ImportRule[];
  currency: Currency;
  expectBack: boolean;
  onExpectBackChange: (value: boolean) => void;
  /** Set while logging money back for an earlier expense. */
  linkLabel: string | null;
  onCancelLink: () => void;
  saving: boolean;
  onSave: (parsed: ParsedEntry) => void;
  /** Opens the full form (another currency, recurring). */
  onDetails?: () => void;
}

/**
 * One-line entry: "<amount> <category> <note> #tags !".
 * Tab (or Enter on an unfinished word) picks the highlighted suggestion,
 * Enter saves, the arrow keys move in the suggestion list.
 */
export const QuickEntryLine = forwardRef<HTMLInputElement, Props>(function QuickEntryLine(
  {
    draft, onDraftChange, categories, tags, rules, currency, expectBack, onExpectBackChange,
    linkLabel, onCancelLink, saving, onSave, onDetails,
  },
  ref
) {
  const { t } = useTranslation();
  const [highlight, setHighlight] = useState(0);
  const [closed, setClosed] = useState(false);

  const parsed = useMemo(() => parseEntry(draft, categories, rules), [draft, categories, rules]);
  const suggestions = useMemo(
    () => (closed ? [] : suggestionsFor(parsed, categories, tags)),
    [closed, parsed, categories, tags]
  );
  const hi = Math.min(highlight, Math.max(0, suggestions.length - 1));
  const picking = parsed.typing === "category" && suggestions.length > 0;
  const back = parsed.expectBack || expectBack;
  const canSave = parsed.amount !== null && !saving;
  const category = categories.find((c) => c.id === parsed.categoryId) ?? null;

  function change(value: string) {
    setHighlight(0);
    setClosed(false);
    onDraftChange(value);
  }

  function accept(index: number) {
    change(applySuggestion(draft, suggestions[index]));
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const lastWord = (draft.match(/\S*$/)?.[0] ?? "").toLowerCase();
    if (suggestions.length > 0) {
      const exact = suggestions[hi].value.toLowerCase() === lastWord;
      if (e.key === "Tab" || (e.key === "Enter" && !exact)) {
        e.preventDefault();
        accept(hi);
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setHighlight((hi + step + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === "Escape") {
        setClosed(true);
        return;
      }
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (canSave) onSave(parsed);
    }
  }

  let help = "";
  if (linkLabel) help = t("wallet.entry.help.link", { note: linkLabel });
  else if (!draft.trim()) help = t("wallet.entry.help.empty");
  else if (parsed.amount === null) help = t("wallet.entry.help.amountFirst");
  else if (picking) help = t("wallet.entry.help.picking", { label: suggestions[hi].label });
  else if (!parsed.categoryId) help = t("wallet.entry.help.noCategory");
  else if (parsed.categoryFrom === "rule") help = t("wallet.entry.help.fromRule");

  return (
    <div className="flex flex-col gap-3">
      <label htmlFor="quick-entry" className="sr-only">
        {t("wallet.entry.label")}
      </label>
      <div className="relative">
        <div className="flex h-14 items-center gap-2 rounded-xl border-2 border-foreground bg-white pl-4 pr-2 focus-within:ring-4 focus-within:ring-emerald-100">
          <input
            id="quick-entry"
            ref={ref}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={draft}
            onChange={(e) => change(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={t("wallet.entry.placeholder")}
            role="combobox"
            aria-expanded={suggestions.length > 0}
            aria-controls="quick-suggestions"
            aria-activedescendant={suggestions.length ? `quick-sugg-${hi}` : undefined}
            className="min-w-0 flex-1 bg-transparent font-mono text-xl outline-none placeholder:text-muted-foreground/60"
          />
          {linkLabel ? (
            <Button type="button" variant="outline" size="sm" onClick={onCancelLink}>
              <Undo2 className="mr-1 h-4 w-4" /> {t("wallet.entry.cancelBack")}
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-pressed={back}
              onClick={() => onExpectBackChange(!expectBack)}
              className={cn("whitespace-nowrap", back && "border-orange-700 bg-orange-100 text-orange-800 hover:bg-orange-100")}
            >
              <Undo2 className="mr-1 h-4 w-4" /> {t("wallet.entry.expectBack")}
            </Button>
          )}
          {onDetails && (
            <Button type="button" variant="outline" size="sm" onClick={onDetails} className="hidden sm:inline-flex">
              {t("wallet.entry.details")}
            </Button>
          )}
          <Button
            type="button"
            disabled={!canSave}
            onClick={() => onSave(parsed)}
            className="bg-emerald-700 hover:bg-emerald-800"
          >
            {t("wallet.entry.save")}
          </Button>
        </div>

        {suggestions.length > 0 && (
          <div
            id="quick-suggestions"
            role="listbox"
            className="absolute left-0 top-[62px] z-20 w-80 rounded-xl border bg-white p-1.5 shadow-lg"
          >
            <div className="px-2 pb-1.5 pt-1 text-[11px] text-muted-foreground">
              {t("wallet.entry.tabToPick", { kind: parsed.typing === "tag" ? t("common.tags") : t("common.categories") })}
            </div>
            {suggestions.map((s, i) => (
              <button
                key={s.label + i}
                id={`quick-sugg-${i}`}
                type="button"
                role="option"
                aria-selected={i === hi}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => accept(i)}
                className={cn(
                  "flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm",
                  i === hi ? "bg-muted" : "hover:bg-muted/60"
                )}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} />
                <span>{s.label}</span>
                <span className="ml-auto text-[11px] text-muted-foreground">
                  {s.isNew ? t("wallet.entry.newTag") : s.kind === "tag" ? t("wallet.entry.kindTag") : t("wallet.entry.kindCategory")}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex min-h-7 flex-wrap items-center gap-1.5">
        {parsed.amount !== null && (
          <Chip kind={t("wallet.entry.chip.amount")} className="bg-foreground text-background">
            {formatCurrency(linkLabel ? Math.abs(parsed.amount) : parsed.amount, currency)}
          </Chip>
        )}
        {parsed.amount !== null && (
          <Chip
            kind={parsed.categoryFrom === "rule" ? t("wallet.entry.chip.rule") : t("wallet.entry.chip.category")}
            className={category || picking ? "bg-emerald-50 text-emerald-800" : "bg-orange-100 text-orange-800"}
          >
            {picking ? `${suggestions[hi].label}?` : category?.name ?? t("common.uncategorized")}
          </Chip>
        )}
        {parsed.note && !picking && <Chip kind={t("wallet.entry.chip.note")} className="bg-muted">{parsed.note}</Chip>}
        {parsed.tagNames.map((name) => (
          <Chip key={name} kind={t("wallet.entry.chip.tag")} className="bg-blue-50 text-blue-700">#{name}</Chip>
        ))}
        {back && parsed.amount !== null && parsed.amount < 0 && !linkLabel && (
          <Chip kind={t("wallet.entry.chip.back")} className="bg-orange-100 text-orange-800">
            {t("wallet.entry.expect", { amount: formatCurrency(Math.abs(parsed.amount), currency) })}
          </Chip>
        )}
        <span className="text-xs text-muted-foreground">{help}</span>
      </div>

      <div className="flex flex-wrap gap-4 border-t pt-2 text-xs text-muted-foreground">
        <span><Trans i18nKey="wallet.entry.keys.accept" components={{ k: <Kbd /> }} /></span>
        <span><Trans i18nKey="wallet.entry.keys.move" components={{ k: <Kbd /> }} /></span>
        <span><Trans i18nKey="wallet.entry.keys.save" components={{ k: <Kbd /> }} /></span>
        <span><Trans i18nKey="wallet.entry.keys.income" components={{ k: <Kbd /> }} /></span>
        <span><Trans i18nKey="wallet.entry.keys.back" components={{ k: <Kbd /> }} /></span>
      </div>
    </div>
  );
});

function Chip({ kind, className, children }: { kind: string; className?: string; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium", className)}>
      <span className="text-[10px] uppercase tracking-wider opacity-70">{kind}</span>
      {children}
    </span>
  );
}

function Kbd({ children }: { children?: React.ReactNode }) {
  return (
    <kbd className="inline-block rounded border border-b-2 bg-white px-1.5 font-mono text-[11px] text-foreground/80">
      {children}
    </kbd>
  );
}
