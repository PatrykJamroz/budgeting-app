"use client";

import React, { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SavingsGoal, useCreateGoal, useUpdateGoal } from "@/api/savingsGoals";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";

interface SavingsGoalDialogProps {
  walletId: string;
  goalToEdit?: SavingsGoal | null;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  walletCurrency: string;
}

export function SavingsGoalDialog({
  walletId,
  goalToEdit,
  isOpen,
  onOpenChange,
  walletCurrency,
}: SavingsGoalDialogProps) {
  const { t } = useTranslation();
  const [name, setName] = useState(goalToEdit?.name || "");
  const [targetAmount, setTargetAmount] = useState(goalToEdit?.target_amount || "");
  const [targetDate, setTargetDate] = useState(goalToEdit?.target_date || "");
  const [isLoading, setIsLoading] = useState(false);

  const createGoal = useCreateGoal(walletId);
  const updateGoal = useUpdateGoal(walletId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);

    try {
      if (goalToEdit) {
        await updateGoal.mutateAsync({
          goalId: goalToEdit.id,
          data: {
            name,
            target_amount: targetAmount,
            target_date: targetDate,
          },
        });
        toast.success(t("wallet.goalDialog.updated"));
      } else {
        await createGoal.mutateAsync({
          name,
          target_amount: targetAmount,
          target_date: targetDate,
        });
        toast.success(t("wallet.goalDialog.created"));
      }
      onOpenChange(false);
      setName("");
      setTargetAmount("");
      setTargetDate("");
    } catch {
      toast.error(t("wallet.goalDialog.saveFailed"));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {goalToEdit ? t("wallet.goalDialog.editTitle") : t("wallet.goalDialog.createTitle")}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Label htmlFor="goal-name">{t("wallet.goalDialog.name")}</Label>
            <Input
              id="goal-name"
              placeholder={t("wallet.goalDialog.namePlaceholder")}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
          <div>
            <Label htmlFor="target-amount">{t("wallet.goalDialog.targetAmount")}</Label>
            <div className="flex items-center gap-2">
              <Input
                id="target-amount"
                type="number"
                step="0.01"
                min="0"
                placeholder="0.00"
                value={targetAmount}
                onChange={(e) => setTargetAmount(e.target.value)}
                required
              />
              <span className="text-sm text-muted-foreground">
                {walletCurrency.toUpperCase()}
              </span>
            </div>
          </div>
          <div>
            <Label htmlFor="target-date">{t("wallet.goalDialog.targetDate")}</Label>
            <Input
              id="target-date"
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              required
            />
          </div>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={isLoading || !name || !targetAmount || !targetDate}
            >
              {isLoading ? t("common.saving") : t("wallet.goalDialog.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
