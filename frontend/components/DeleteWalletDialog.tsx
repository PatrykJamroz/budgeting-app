"use client";

import { useState } from "react";
import { axiosInstance } from "@/api/axiosInstance";
import { toast } from "sonner";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useTranslation } from "react-i18next";

interface DeleteWalletDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    walletId: string;
    walletName: string;
    onDeleted: () => void;
}

export function DeleteWalletDialog({
    open,
    onOpenChange,
    walletId,
    walletName,
    onDeleted,
}: DeleteWalletDialogProps) {
    const { t } = useTranslation();
    const [deleting, setDeleting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function handleDelete() {
        setDeleting(true);
        setError(null);
        try {
            await axiosInstance.delete(`wallets/${walletId}/`);
            toast.success(t("general.deleteWallet.deleted"));
            onOpenChange(false);
            onDeleted();
        } catch {
            setError(t("general.deleteWallet.failed"));
            toast.error(t("general.deleteWallet.failedToast"));
        } finally {
            setDeleting(false);
        }
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>{t("general.deleteWallet.title", { name: walletName })}</DialogTitle>
                </DialogHeader>

                <p className="text-sm text-gray-600">
                    {t("general.deleteWallet.body")}
                </p>

                {error && <p className="text-sm text-red-500">{error}</p>}

                <div className="flex justify-end gap-2 pt-2">
                    <Button variant="outline" onClick={() => onOpenChange(false)} disabled={deleting}>
                        {t("common.cancel")}
                    </Button>
                    <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
                        {deleting ? t("common.deleting") : t("general.deleteWallet.confirm")}
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    );
}
