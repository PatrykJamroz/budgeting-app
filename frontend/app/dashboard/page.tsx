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
import { dayLabel, monthYearLabel } from "@/lib/dates";
import { useTranslation } from "react-i18next";
import { useLocale } from "@/i18n/useLocale";
import { getProfile, patchProfile } from "@/api/profile";
import { WalletDialog } from "@/components/WalletDialog";
import { DeleteWalletDialog } from "@/components/DeleteWalletDialog";

const CURRENCIES: Currency[] = ["usd", "eur", "gbp", "pln"];

export default function DashboardPage() {
    const { session } = useAuthContext();
    const { t } = useTranslation();
    const { locale } = useLocale();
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
                return t("general.dashboard.errors.unreachable");
            }
            const status = error.response.status;
            if (status >= 500) {
                // Through the /api forwarding, a stopped backend also shows
                // up as a 5xx from Next.js, so name both causes.
                return t("general.dashboard.errors.backendDown", { status });
            }
            return t("general.dashboard.errors.serverError", { status });
        }
        return t("general.dashboard.errors.generic");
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
    const monthName = monthYearLabel(now.getFullYear(), now.getMonth(), locale);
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
                left={<h1 className="text-base font-bold">{t("general.dashboard.title")}</h1>}
                right={
                    <>
                        <AIAssistant />
                        <Button variant="outline" size="sm" onClick={() => setWalletDialogOpen(true)}>
                            <Plus className="mr-1.5 h-4 w-4" /> {t("general.dashboard.newWallet")}
                        </Button>
                    </>
                }
            >
                {loadError ? (
                    <Panel className="flex flex-col items-center gap-2 px-5 py-12 text-center">
                        <AlertCircle className="h-8 w-8 text-red-600" />
                        <h2 className="font-semibold">{t("general.dashboard.loadErrorTitle")}</h2>
                        <p className="text-muted-foreground">{loadError}</p>
                        <Button className="mt-3" onClick={loadAll}>
                            <RefreshCw className="mr-2 h-4 w-4" /> {t("general.tryAgain")}
                        </Button>
                    </Panel>
                ) : (
                    <>
                        <div className="flex flex-wrap items-end justify-between gap-4">
                            <HeadlineFigure
                                label={t("general.dashboard.totalBalance")}
                                value={summary ? formatCurrency(summary.total_balance, baseCurrency) : "—"}
                                extra={
                                    <select
                                        aria-label={t("general.dashboard.currencyForTotals")}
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
                                {t("general.dashboard.across", { count: wallets.length, currency: baseCurrency.toUpperCase() })}
                            </p>
                        </div>

                        {dashboardError && (
                            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-800">
                                <AlertCircle className="h-4 w-4 shrink-0" />
                                {t("general.dashboard.summaryFailed")}
                                <Button variant="link" className="h-auto p-0 text-amber-900" onClick={loadAll}>
                                    {t("general.tryAgain")}
                                </Button>
                            </div>
                        )}

                        <div className="flex flex-wrap items-start gap-5">
                            <div className="flex min-w-0 flex-[999_1_600px] flex-col gap-4">
                                <Panel className="overflow-hidden">
                                    <PanelHeader
                                        title={t("common.wallets")}
                                        note={t("general.dashboard.walletsNote")}
                                    />
                                    {wallets.length === 0 ? (
                                        <div className="flex flex-col items-center gap-2 px-5 py-12 text-center">
                                            <h3 className="font-semibold">{t("general.dashboard.noWallets")}</h3>
                                            <p className="text-muted-foreground">{t("general.dashboard.noWalletsHint")}</p>
                                            <Button className="mt-3" onClick={() => setWalletDialogOpen(true)}>
                                                <Plus className="mr-2 h-4 w-4" /> {t("general.dashboard.createWallet")}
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
                                                                    ? t("general.dashboard.lastEntry", { day: `${dayLabel(wallet.last_transaction_date, locale)}.${wallet.last_transaction_date.slice(0, 4)}` })
                                                                    : t("general.dashboard.noEntries")}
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
                                                        aria-label={t("general.dashboard.deleteWallet", { name: wallet.name })}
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
                                        <PanelHeader title={monthName} note={t("general.dashboard.monthNote", { currency: baseCurrency.toUpperCase() })} />
                                        <div className="grid grid-cols-3">
                                            <Stat label={t("common.income")} value={formatCurrency(summary.total_income_this_month, baseCurrency)} className={INCOME_TEXT} />
                                            <Stat label={t("common.expenses")} value={formatCurrency(summary.total_expenses_this_month, baseCurrency)} className={EXPENSE_TEXT} />
                                            <Stat
                                                label={t("general.dashboard.netThisMonth")}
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
