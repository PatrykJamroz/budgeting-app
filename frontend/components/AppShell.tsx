"use client";

/**
 * The page frame the wallet page set: a beige page, a white top bar, and
 * white rounded panels. Other screens use these pieces so they look the same.
 */

import React from "react";
import { Loader2 } from "lucide-react";
import { UserMenu } from "@/components/UserMenu";
import { cn } from "@/lib/utils";

export const PAGE_BG = "bg-[#F5F4EF]";

/** Page with the white top bar. `left` holds navigation and the title, `right` the page actions. */
export function AppShell({
  left,
  right,
  children,
  className,
}: {
  left: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-h-screen text-sm text-foreground", PAGE_BG)}>
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">{left}</div>
          <div className="ml-auto flex items-center gap-2">
            {right}
            <UserMenu />
          </div>
        </div>
      </header>
      <main className={cn("mx-auto flex max-w-[1360px] flex-col gap-4 px-4 pb-12 pt-5 sm:px-6", className)}>
        {children}
      </main>
    </div>
  );
}

/** Full-page message while a page loads or after it failed. */
export function PageMessage({ loading, children }: { loading?: boolean; children?: React.ReactNode }) {
  return (
    <div className={cn("flex min-h-screen flex-col items-center justify-center gap-3", PAGE_BG)}>
      {loading && <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />}
      {children}
    </div>
  );
}

/** White rounded panel, as on the wallet page. */
export function Panel({ className, children, ...props }: React.HTMLAttributes<HTMLElement>) {
  return (
    <section className={cn("rounded-2xl border bg-white", className)} {...props}>
      {children}
    </section>
  );
}

/** Panel title row with an optional note and actions on the right. */
export function PanelHeader({
  title,
  note,
  actions,
  className,
}: {
  title: React.ReactNode;
  note?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-3 border-b px-5 py-3", className)}>
      <h2 className="text-base font-bold">{title}</h2>
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
      {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
    </div>
  );
}

/** One figure in a row of figures (Income / Expenses / Net). */
export function Stat({
  label,
  value,
  hint,
  className,
}: {
  label: React.ReactNode;
  value: string;
  hint?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className="min-w-0 border-l px-3 py-3 first:border-l-0 sm:px-5">
      <div className="truncate text-xs text-muted-foreground">{label}</div>
      <div className={cn("whitespace-nowrap font-mono text-[13px] font-semibold tabular-nums sm:text-lg", className)}>
        {value}
      </div>
      {hint && <div className="truncate text-[11px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

/** Big figure at the top of a page, like "Balance today". */
export function HeadlineFigure({ label, value, extra }: { label: React.ReactNode; value: string; extra?: React.ReactNode }) {
  return (
    <div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {label}
        {extra}
      </div>
      <div className="font-mono text-3xl font-semibold tracking-tight tabular-nums">{value}</div>
    </div>
  );
}

/** Text colors for money, the same as the wallet page. */
export const INCOME_TEXT = "text-green-700";
export const EXPENSE_TEXT = "text-red-700";
