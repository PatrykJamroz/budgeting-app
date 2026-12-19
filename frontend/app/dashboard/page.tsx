"use client";

import ProtectedRoute from "@/components/ProtectedRoute";
import { axiosInstance } from "@/api/axiosInstance";
import { useEffect, useState } from "react";
import { UserDashboardResponse, Wallet, Currency } from "@/models/wallets";
import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useAuthContext } from "@/contexts/AuthProvider";
import { Plus, Trash2, AlertCircle, RefreshCw, ChevronRight } from "lucide-react";
import axios from "axios";
import {
    AppShell, EXPENSE_TEXT, HeadlineFigure, INCOME_TEXT, PageMessage, Panel, PanelHeader, Stat,
} from "@/components/AppShell";
import { AIAssistant } from "@/components/AIAssistant";
import { CategoryBreakdown } from "@/components/CategoryBreakdown";
import { MonthlyTrendChart } from "@/components/MonthlyTrendChart";
import { formatCurrency, getLocaleCurrency } from "@/lib/currency";
import { dayLabel, MONTH_NAMES } from "@/lib/dates";
import { getProfile, patchProfile } from "@/api/profile";
import { WalletDialog } from "@/components/WalletDialog";
import { DeleteWalletDialog } from "@/components/DeleteWalletDialog";

const CURRENCIES: Currency[] = ["usd", "eur", "gbp", "pln"];

export default function DashboardPage() {
    const { session } = useAuthContext();
    const [wallets, setWallets] = useState<Wallet[]>([]);
    const [dashboard, setDashboard] = useState<UserDashboardResponse | null>(null);
    const [isLoading, setIsLoading] = useState<boolean>(true);
    const [baseCurrency, setBaseCurrency] = useState<Currency>("usd");
    const [walletDialogOpen, setWalletDialogOpen] = useState(false);
    const [deleteTarget, setDeleteTarget] = useState<Wallet | null>(null);
    // Why loading failed, so the page never shows "No wallets" for a server
    // it could not reach.
    const [loadError, setLoadError] = useState<string | null>(null);
    const [dashboardError, setDashboardError] = useState(false);
    const router = useRouter();

    function describeLoadError(error: unknown): string {
        if (axios.isAxiosError(error)) {
            if (!error.response) {
                return "Cannot reach the server. Check that the home PC is on and on the network.";
            }
            const status = error.response.status;
            if (status >= 500) {
                // Through the /api forwarding, a stopped backend also shows
                // up as a 5xx from Next.js, so name both causes.
                return `The backend is not running or failed (HTTP ${status}). Check the budgeting-backend service on the home PC.`;
            }
            return `The server answered with an error (HTTP ${status}).`;
        }
        return "Something went wrong while loading your data.";
    }

    async function fetchDashboard(currency: Currency) {
        try {
            const response = await axiosInstance.get<UserDashboardResponse>("dashboard/", {
                params: { base_currency: currency },
            });
            setDashboard(response.data);
            setDashboardError(false);
        } catch (error) {
            console.error("Failed to fetch dashboard:", error);
            setDashboardError(true);
        }
    }

    async function loadAll() {
        setIsLoading(true);
        setLoadError(null);
        try {
            const [walletsRes, profile] = await Promise.all([
                axiosInstance.get<Wallet[]>("wallets/"),
                getProfile().catch(() => ({ preferred_currency: null })),
            ]);
            setWallets(walletsRes.data);
            const currency = profile.preferred_currency ?? getLocaleCurrency();
            setBaseCurrency(currency);
            await fetchDashboard(currency);
        } catch (error) {
            console.error("Failed to load dashboard:", error);
            setLoadError(describeLoadError(error));
        } finally {
            setIsLoading(false);
        }
    }

    async function handleCurrencyChange(currency: Currency) {
        setBaseCurrency(currency);
        await Promise.all([
            patchProfile(currency).catch(() => {}),
            fetchDashboard(currency),
        ]);
    }

    useEffect(() => {
        if (session) {
            loadAll();
        }
    }, [session]);

    const now = new Date();
    const monthName = `${MONTH_NAMES[now.getMonth()]} ${now.getFullYear()}`;
    const summary = dashboard?.summary;
    const net = Number(summary?.net_this_month ?? 0);

    if (isLoading && wallets.length === 0 && !loadError) {
        return (
            <ProtectedRoute>
                <PageMessage loading />
            </ProtectedRoute>
        );
    }

    return (
        <ProtectedRoute>
            <AppShell
                left={<h1 className="text-base font-bold">All wallets</h1>}
                right={
                    <>
                        <AIAssistant />
                        <Button variant="outline" size="sm" onClick={() => setWalletDialogOpen(true)}>
                            <Plus className="mr-1.5 h-4 w-4" /> New wallet
                        </Button>
                    </>
                }
            >
                {loadError ? (
                    <Panel className="flex flex-col items-center gap-2 px-5 py-12 text-center">
                        <AlertCircle className="h-8 w-8 text-red-600" />
                        <h2 className="font-semibold">Could not load your data</h2>
                        <p className="text-muted-foreground">{loadError}</p>
                        <Button className="mt-3" onClick={loadAll}>
                            <RefreshCw className="mr-2 h-4 w-4" /> Try again
                        </Button>
                    </Panel>
                ) : (
                    <>
                        <div className="flex flex-wrap items-end justify-between gap-4">
                            <HeadlineFigure
                                label="Total balance"
                                value={summary ? formatCurrency(summary.total_balance, baseCurrency) : "—"}
                                extra={
                                    <select
                                        aria-label="Currency for totals"
                                        className="h-6 rounded-md border bg-white px-1 text-xs font-medium"
                                        value={baseCurrency}
                                        onChange={(e) => handleCurrencyChange(e.target.value as Currency)}
                                    >
                                        {CURRENCIES.map((c) => (
                                            <option key={c} value={c}>{c.toUpperCase()}</option>
                                        ))}
                                    </select>
                                }
                            />
                            <p className="text-[13px] text-muted-foreground">
                                Across {wallets.length} wallet{wallets.length !== 1 ? "s" : ""}, converted to {baseCurrency.toUpperCase()}
                            </p>
                        </div>

                        {dashboardError && (
                            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-800">
                                <AlertCircle className="h-4 w-4 shrink-0" />
                                The summary could not be loaded. Your wallets are below.
                                <Button variant="link" className="h-auto p-0 text-amber-900" onClick={loadAll}>
                                    Try again
                                </Button>
                            </div>
                        )}

                        <div className="flex flex-wrap items-start gap-5">
                            <div className="flex min-w-0 flex-[999_1_600px] flex-col gap-4">
                                <Panel className="overflow-hidden">
                                    <PanelHeader
                                        title="Wallets"
                                        note="Open one to log and review"
                                    />
                                    {wallets.length === 0 ? (
                                        <div className="flex flex-col items-center gap-2 px-5 py-12 text-center">
                                            <h3 className="font-semibold">No wallets yet</h3>
                                            <p className="text-muted-foreground">A wallet holds the money you track: an account, cash, a card.</p>
                                            <Button className="mt-3" onClick={() => setWalletDialogOpen(true)}>
                                                <Plus className="mr-2 h-4 w-4" /> Create wallet
                                            </Button>
                                        </div>
                                    ) : (
                                        <ul>
                                            {wallets.map((wallet) => (
                                                <li key={wallet.id} className="group flex items-center border-t first:border-t-0 hover:bg-muted/50">
                                                    <button
                                                        className="flex min-w-0 flex-1 items-center gap-4 px-5 py-3.5 text-left"
                                                        onClick={() => router.push(`/wallet/${wallet.id}`)}
                                                    >
                                                        <div className="min-w-0 flex-1">
                                                            <div className="truncate font-semibold">{wallet.name}</div>
                                                            <div className="text-xs text-muted-foreground">
                                                                {wallet.currency.toUpperCase()} · {wallet.last_transaction_date
                                                                    ? `Last entry ${dayLabel(wallet.last_transaction_date)}.${wallet.last_transaction_date.slice(0, 4)}`
                                                                    : "No entries yet"}
                                                            </div>
                                                        </div>
                                                        <span className={`whitespace-nowrap font-mono text-base font-semibold tabular-nums ${Number(wallet.balance) < 0 ? EXPENSE_TEXT : ""}`}>
                                                            {formatCurrency(wallet.balance, wallet.currency)}
                                                        </span>
                                                        <ChevronRight className="h-4 w-4 text-muted-foreground" />
                                                    </button>
                                                    <Button
                                                        variant="ghost"
                                                        size="icon"
                                                        className="mr-3 h-8 w-8 text-muted-foreground opacity-0 hover:text-red-600 focus-visible:opacity-100 group-hover:opacity-100"
                                                        aria-label={`Delete ${wallet.name}`}
                                                        onClick={() => setDeleteTarget(wallet)}
                                                    >
                                                        <Trash2 className="h-4 w-4" />
                                                    </Button>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </Panel>

                                {summary && (
                                    <Panel className="overflow-hidden">
                                        <PanelHeader title={monthName} note={`All wallets, in ${baseCurrency.toUpperCase()}`} />
                                        <div className="grid grid-cols-3">
                                            <Stat label="Income" value={formatCurrency(summary.total_income_this_month, baseCurrency)} className={INCOME_TEXT} />
                                            <Stat label="Expenses" value={formatCurrency(summary.total_expenses_this_month, baseCurrency)} className={EXPENSE_TEXT} />
                                            <Stat
                                                label="Net this month"
                                                value={`${net > 0 ? "+" : ""}${formatCurrency(net, baseCurrency)}`}
                                                className={net < 0 ? EXPENSE_TEXT : ""}
                                            />
                                        </div>
                                    </Panel>
                                )}

                                {dashboard && <MonthlyTrendChart data={dashboard.monthly_trend} />}
                            </div>

                            <aside className="flex w-full flex-[1_1_300px] flex-col gap-3.5 lg:max-w-[380px]">
                                {dashboard && (
                                    <CategoryBreakdown data={dashboard.spending_by_category} />
                                )}
                            </aside>
                        </div>
                    </>
                )}
            </AppShell>
            <WalletDialog
                open={walletDialogOpen}
                onOpenChange={setWalletDialogOpen}
                onSaved={loadAll}
            />
            {deleteTarget && (
                <DeleteWalletDialog
                    open={!!deleteTarget}
                    onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}
                    walletId={deleteTarget.id}
                    walletName={deleteTarget.name}
                    onDeleted={loadAll}
                />
            )}
        </ProtectedRoute>
    );
}
