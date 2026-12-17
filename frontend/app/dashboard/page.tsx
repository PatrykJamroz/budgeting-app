"use client";

import ProtectedRoute from "@/components/ProtectedRoute";
import { axiosInstance } from "@/api/axiosInstance";
import { useEffect, useState } from "react";
import { UserDashboardResponse, Wallet, Currency } from "@/models/wallets";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useAuthContext } from "@/contexts/AuthProvider";
import { Wallet as WalletIcon, Plus, Trash2, AlertCircle, RefreshCw } from "lucide-react";
import axios from "axios";
import { UserMenu } from "@/components/UserMenu";
import { MetricsSummaryCards } from "@/components/MetricsSummaryCards";
import { CategoryBreakdown } from "@/components/CategoryBreakdown";
import { MonthlyTrendChart } from "@/components/MonthlyTrendChart";
import { formatCurrency, getLocaleCurrency } from "@/lib/currency";
import { getProfile, patchProfile } from "@/api/profile";
import { WalletDialog } from "@/components/WalletDialog";
import { DeleteWalletDialog } from "@/components/DeleteWalletDialog";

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

    return (
        <ProtectedRoute>
            <div className="min-h-screen bg-gray-50">
                <header className="bg-white shadow-sm">
                    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
                        <div className="flex justify-between items-center">
                            <div>
                                <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
                                <p className="text-sm text-gray-500">Welcome back, {session?.user.username}</p>
                            </div>
                            <UserMenu />
                        </div>
                    </div>
                </header>

                <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
                    {loadError && !isLoading ? (
                        <Card>
                            <CardContent className="py-12">
                                <div className="text-center">
                                    <AlertCircle className="mx-auto h-12 w-12 text-red-400" />
                                    <h3 className="mt-2 text-sm font-medium text-gray-900">
                                        Could not load your data
                                    </h3>
                                    <p className="mt-1 text-sm text-gray-500">{loadError}</p>
                                    <div className="mt-6">
                                        <Button onClick={loadAll}>
                                            <RefreshCw className="mr-2 h-4 w-4" />
                                            Try again
                                        </Button>
                                    </div>
                                </div>
                            </CardContent>
                        </Card>
                    ) : (
                    <>
                    {dashboardError && !isLoading && (
                        <div className="flex items-center gap-2 rounded-md bg-amber-50 p-3 text-sm text-amber-700">
                            <AlertCircle className="h-4 w-4 shrink-0" />
                            The summary could not be loaded. Your wallets are below.
                            <Button variant="link" className="h-auto p-0 text-amber-800" onClick={loadAll}>
                                Try again
                            </Button>
                        </div>
                    )}
                    {dashboard ? (
                        <>
                            <MetricsSummaryCards
                                summary={dashboard.summary}
                                walletCount={wallets.length}
                                baseCurrency={baseCurrency}
                                onCurrencyChange={handleCurrencyChange}
                            />

                            <div className="grid gap-6 lg:grid-cols-2">
                                <MonthlyTrendChart data={dashboard.monthly_trend} />
                                <CategoryBreakdown data={dashboard.spending_by_category} />
                            </div>
                        </>
                    ) : isLoading ? (
                        <div className="text-center py-12">
                            <p className="text-gray-500">Loading dashboard…</p>
                        </div>
                    ) : null}

                    <div>
                        <div className="flex justify-between items-center mb-6">
                            <h2 className="text-xl font-semibold">Your Wallets</h2>
                            <Button onClick={() => setWalletDialogOpen(true)}>
                                <Plus className="mr-2 h-4 w-4" />
                                New Wallet
                            </Button>
                        </div>

                        {isLoading ? (
                            <div className="text-center py-12">
                                <p className="text-gray-500">Loading wallets...</p>
                            </div>
                        ) : wallets.length === 0 ? (
                            <Card>
                                <CardContent className="py-12">
                                    <div className="text-center">
                                        <WalletIcon className="mx-auto h-12 w-12 text-gray-400" />
                                        <h3 className="mt-2 text-sm font-medium text-gray-900">No wallets</h3>
                                        <p className="mt-1 text-sm text-gray-500">Get started by creating a new wallet.</p>
                                        <div className="mt-6">
                                            <Button onClick={() => setWalletDialogOpen(true)}>
                                                <Plus className="mr-2 h-4 w-4" />
                                                Create Wallet
                                            </Button>
                                        </div>
                                    </div>
                                </CardContent>
                            </Card>
                        ) : (
                            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                                {wallets.map((wallet) => (
                                    <Card
                                        key={wallet.id}
                                        className="cursor-pointer hover:shadow-lg transition-shadow"
                                        onClick={() => router.push(`/wallet/${wallet.id}`)}
                                    >
                                        <CardHeader>
                                            <CardTitle className="flex items-center justify-between">
                                                <span>{wallet.name}</span>
                                                <div className="flex items-center gap-1">
                                                    <Button
                                                        variant="ghost"
                                                        size="icon"
                                                        className="h-7 w-7 text-gray-400 hover:text-red-500"
                                                        onClick={(e) => { e.stopPropagation(); setDeleteTarget(wallet); }}
                                                    >
                                                        <Trash2 className="h-4 w-4" />
                                                    </Button>
                                                    <WalletIcon className="h-5 w-5 text-gray-400" />
                                                </div>
                                            </CardTitle>
                                            <CardDescription>
                                                Currency: {wallet.currency.toUpperCase()}
                                            </CardDescription>
                                        </CardHeader>
                                        <CardContent>
                                            <div className="space-y-2">
                                                <div className="flex justify-between">
                                                    <span className="text-sm text-gray-500">Balance:</span>
                                                    <span className={`text-sm font-semibold ${Number(wallet.balance) >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                                                        {formatCurrency(wallet.balance, wallet.currency)}
                                                    </span>
                                                </div>
                                                <div className="flex justify-between">
                                                    <span className="text-sm text-gray-500">Initial Value:</span>
                                                    <span className="text-sm">{formatCurrency(wallet.initial_value, wallet.currency)}</span>
                                                </div>
                                            </div>
                                        </CardContent>
                                    </Card>
                                ))}
                            </div>
                        )}
                    </div>
                    </>
                    )}
                </main>
            </div>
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
