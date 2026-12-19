"use client";

import { useState, useEffect } from "react";
import { axiosInstance } from "@/api/axiosInstance";
import { Wallet, WalletFormData, Currency } from "@/models/wallets";
import { toast } from "sonner";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { useTranslation } from "react-i18next";

const CURRENCIES: Currency[] = ["usd", "eur", "gbp", "pln"];

// Money math in whole cents, so 0.1 + 0.2 style float errors never show up.
const toCents = (value: string | number) => Math.round(Number(value) * 100);
const fromCents = (cents: number) => (cents / 100).toFixed(2);

interface WalletDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onSaved: () => void;
    // When set, the dialog edits this wallet (PATCH) instead of creating one.
    wallet?: Wallet | null;
}

export function WalletDialog({ open, onOpenChange, onSaved, wallet }: WalletDialogProps) {
    const { t } = useTranslation();
    const isEdit = !!wallet;
    const [name, setName] = useState("");
    const [initialValue, setInitialValue] = useState("0");
    // Edit mode only: the balance the wallet should show. Changing it moves
    // the initial value by the same amount ("balancing"), and the reverse.
    const [currentBalance, setCurrentBalance] = useState("0");
    const [currency, setCurrency] = useState<Currency>("usd");
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) {
            setError(null);
            return;
        }
        if (wallet) {
            setName(wallet.name);
            setInitialValue(fromCents(toCents(wallet.initial_value)));
            setCurrentBalance(fromCents(toCents(wallet.balance)));
            setCurrency(wallet.currency);
        } else {
            setName("");
            setInitialValue("0");
            setCurrency("usd");
        }
    }, [open, wallet]);

    // Sum of the wallet's transactions: balance minus initial value.
    const transactionsCents = wallet ? toCents(wallet.balance) - toCents(wallet.initial_value) : 0;

    function handleInitialChange(value: string) {
        setInitialValue(value);
        if (value.trim() !== "" && !isNaN(Number(value))) {
            setCurrentBalance(fromCents(toCents(value) + transactionsCents));
        }
    }

    function handleBalanceChange(value: string) {
        setCurrentBalance(value);
        if (value.trim() !== "" && !isNaN(Number(value))) {
            setInitialValue(fromCents(toCents(value) - transactionsCents));
        }
    }

    async function handleSave() {
        if (!name.trim()) {
            setError(t("general.walletDialog.nameRequired"));
            return;
        }
        const iv = toCents(initialValue) / 100;
        if (initialValue.trim() === "" || isNaN(iv)) {
            setError(t("general.walletDialog.initialNotNumber"));
            return;
        }

        setSaving(true);
        setError(null);
        try {
            if (isEdit && wallet) {
                const payload: Partial<WalletFormData> = { name: name.trim(), initial_value: iv };
                await axiosInstance.patch(`wallets/${wallet.id}/`, payload);
                toast.success(t("general.walletDialog.updated"));
            } else {
                const payload: WalletFormData = { name: name.trim(), initial_value: iv, currency };
                await axiosInstance.post("wallets/", payload);
                toast.success(t("general.walletDialog.created"));
            }
            onOpenChange(false);
            onSaved();
        } catch (err) {
            const data = (err as { response?: { data?: Record<string, string[]> } })?.response?.data;
            const msg = data ? Object.values(data).flat().join(" ") : (isEdit ? t("general.walletDialog.updateFailed") : t("general.walletDialog.createFailed"));
            setError(msg);
            toast.error(t("general.walletDialog.saveFailedToast"));
        } finally {
            setSaving(false);
        }
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>{isEdit ? t("general.walletDialog.editTitle") : t("general.walletDialog.newTitle")}</DialogTitle>
                </DialogHeader>

                <div className="grid gap-4 py-2">
                    <div className="grid gap-1">
                        <Label htmlFor="wallet-name">{t("general.walletDialog.name")}</Label>
                        <Input
                            id="wallet-name"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder={t("general.walletDialog.namePlaceholder")}
                        />
                    </div>

                    <div className="grid gap-1">
                        <Label htmlFor="wallet-currency">{t("general.walletDialog.currency")}</Label>
                        <Select value={currency} onValueChange={(v) => setCurrency(v as Currency)} disabled={isEdit}>
                            <SelectTrigger id="wallet-currency">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {CURRENCIES.map((c) => (
                                    <SelectItem key={c} value={c}>
                                        {c.toUpperCase()}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        {isEdit && (
                            <p className="text-xs text-muted-foreground">
                                {t("general.walletDialog.currencyLocked")}
                            </p>
                        )}
                    </div>

                    {isEdit && (
                        <div className="grid gap-1">
                            <Label htmlFor="wallet-balance">{t("general.walletDialog.currentBalance")}</Label>
                            <Input
                                id="wallet-balance"
                                type="number"
                                step="0.01"
                                value={currentBalance}
                                onChange={(e) => handleBalanceChange(e.target.value)}
                                placeholder="0.00"
                            />
                            <p className="text-xs text-muted-foreground">
                                {t("general.walletDialog.balanceHint")}
                            </p>
                        </div>
                    )}

                    <div className="grid gap-1">
                        <Label htmlFor="wallet-initial">{t("general.walletDialog.initialValue")}</Label>
                        <Input
                            id="wallet-initial"
                            type="number"
                            step="0.01"
                            value={initialValue}
                            onChange={(e) => handleInitialChange(e.target.value)}
                            placeholder="0.00"
                        />
                        <p className="text-xs text-muted-foreground">
                            {isEdit
                                ? t("general.walletDialog.initialHintEdit")
                                : t("general.walletDialog.initialHintNew")}
                        </p>
                    </div>

                    {error && <p className="text-sm text-red-500">{error}</p>}
                </div>

                <div className="flex justify-end gap-2">
                    <Button variant="outline" onClick={() => onOpenChange(false)}>
                        {t("common.cancel")}
                    </Button>
                    <Button onClick={handleSave} disabled={saving}>
                        {saving ? t("common.saving") : isEdit ? t("general.saveChanges") : t("general.walletDialog.createWallet")}
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
