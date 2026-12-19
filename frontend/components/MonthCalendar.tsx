"use client";

import { useTranslation } from "react-i18next";
import { Transaction } from "@/models/wallets";
import { useLocale } from "@/i18n/useLocale";
import { addDays, dayLabel, monthFirst, monthLast, monthYearLabel } from "@/lib/dates";
import { cn } from "@/lib/utils";

interface Props {
  /** Any day of the month to show. */
  month: string;
  byDay: Record<string, Transaction[]>;
  selected: string;
  today: string;
  lastEntry: string | null;
  onPick: (day: string) => void;
}

/** One month, Monday first. Each day is shaded by how many entries it has. */
export function MonthCalendar({ month, byDay, selected, today, lastEntry, onPick }: Props) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const first = monthFirst(month);
  const offset = (new Date(first + "T00:00:00Z").getUTCDay() + 6) % 7;
  const days: string[] = [];
  for (let d = first; d <= monthLast(first); d = addDays(d, 1)) days.push(d);

  return (
    <section className="rounded-2xl border bg-white p-3.5">
      <div className="mb-2.5 flex items-baseline justify-between">
        <h2 className="font-semibold">{monthYearLabel(Number(first.slice(0, 4)), Number(first.slice(5, 7)) - 1, locale)}</h2>
        <span className="text-[11px] text-muted-foreground">{t("wallet.calendar.hint")}</span>
      </div>
      <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[11px] text-muted-foreground">
        {weekdayInitials(locale).map((d, i) => <div key={i}>{d}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: offset }, (_, i) => <div key={`blank-${i}`} />)}
        {days.map((day) => {
          const n = (byDay[day] ?? []).length;
          const future = day > today;
          return (
            <button
              key={day}
              type="button"
              disabled={future}
              onClick={() => onPick(day)}
              aria-label={t(day === lastEntry ? "wallet.calendar.dayAriaLast" : "wallet.calendar.dayAria", {
                day: dayLabel(day, locale),
                entries: t("common.entries", { count: n }),
              })}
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
              {day === lastEntry && (
                <span className="absolute bottom-1 left-1/2 h-0.5 w-3.5 -translate-x-1/2 bg-foreground" />
              )}
            </button>
          );
        })}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
        <Legend className="border bg-white" label={t("wallet.calendar.none")} />
        <Legend className="bg-[#CFE4D7]" label="1–2" />
        <Legend className="bg-[#8FC2A6]" label="3+" />
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-3 bg-foreground" /> {t("wallet.calendar.lastEntry")}
        </span>
      </div>
    </section>
  );
}

/** One-letter weekday names, Monday first: M T W T F S S / P W Ś C P S N. */
function weekdayInitials(locale: string): string[] {
  const fmt = new Intl.DateTimeFormat(locale, { weekday: "narrow", timeZone: "UTC" });
  // 2024-01-01 was a Monday.
  return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(Date.UTC(2024, 0, 1 + i))).toUpperCase());
}

function Legend({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={cn("h-2.5 w-2.5 rounded-[3px]", className)} />
      {label}
    </span>
  );
}
