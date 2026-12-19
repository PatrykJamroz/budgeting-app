import React, { useState } from "react";
import { format, formatDistanceToNow } from "date-fns";
import { pl } from "date-fns/locale";
import { Trans, useTranslation } from "react-i18next";
import { useLocale } from "@/i18n/useLocale";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  useSavingsGoals,
  useMonthlySummary,
  useDeleteGoal,
  SavingsGoal,
} from "@/api/savingsGoals";
import { SavingsGoalDialog } from "./SavingsGoalDialog";
import { toast } from "sonner";
import { Pencil, Trash2, Plus } from "lucide-react";

interface SavingsGoalsPanelProps {
  walletId: string;
  walletCurrency: string;
}

export function SavingsGoalsPanel({
  walletId,
  walletCurrency,
}: SavingsGoalsPanelProps) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const dateLocale = locale === "pl" ? pl : undefined;
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<SavingsGoal | null>(null);

  const { data: goals = [], isLoading: goalsLoading } = useSavingsGoals(walletId);
  const { data: summary } = useMonthlySummary(walletId);
  const deleteGoal = useDeleteGoal(walletId);

  const handleDelete = async (goalId: string) => {
    if (!confirm(t("wallet.goals.confirmDelete"))) {
      return;
    }
    try {
      await deleteGoal.mutateAsync(goalId);
      toast.success(t("wallet.goals.deleted"));
    } catch {
      toast.error(t("wallet.goals.deleteFailed"));
    }
  };

  const handleEdit = (goal: SavingsGoal) => {
    setEditingGoal(goal);
    setDialogOpen(true);
  };

  const handleOpenDialog = () => {
    setEditingGoal(null);
    setDialogOpen(true);
  };

  if (goalsLoading) {
    return <div className="text-sm text-muted-foreground">{t("wallet.goals.loading")}</div>;
  }

  return (
    <div className="space-y-4">
      {/* Summary Card */}
      {summary && goals.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">{t("wallet.goals.monthlyTarget")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <p className="text-sm text-muted-foreground">{t("wallet.goals.needToSave")}</p>
                <p className="text-lg font-semibold">
                  {walletCurrency.toUpperCase()} {summary.total_monthly_needed}
                </p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{t("wallet.goals.savedThisMonth")}</p>
                <p className="text-lg font-semibold">
                  {walletCurrency.toUpperCase()} {summary.actual_savings}
                </p>
              </div>
            </div>
            <div className="space-y-2">
              <div className="flex justify-between text-sm">
                <span>{t("wallet.goals.progress")}</span>
                <Badge variant={summary.status === "on_track" ? "default" : "secondary"}>
                  {summary.status === "on_track" ? t("wallet.goals.onTrack") : t("wallet.goals.short")}
                </Badge>
              </div>
              <Progress
                value={
                  Number(summary.total_monthly_needed)
                    ? Math.max(0, Math.min(100, (Number(summary.actual_savings) / Number(summary.total_monthly_needed)) * 100))
                    : 0
                }
              />
              {summary.status === "short" && (
                <p className="text-xs text-muted-foreground">
                  {t("wallet.goals.needMore", {
                    amount: `${walletCurrency.toUpperCase()} ${Math.abs(Number(summary.difference)).toFixed(2)}`,
                  })}
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Goals List */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle className="text-base">{t("wallet.goals.title")}</CardTitle>
          <Button size="sm" onClick={handleOpenDialog}>
            <Plus className="w-4 h-4 mr-1" />
            {t("wallet.goals.add")}
          </Button>
        </CardHeader>
        <CardContent>
          {goals.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("wallet.goals.empty")}
            </p>
          ) : (
            <div className="space-y-3">
              {goals.map((goal) => (
                <div key={goal.id} className="flex items-start justify-between p-3 border rounded">
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <p className="font-medium">{goal.name}</p>
                      <Badge variant={goal.status === "active" ? "default" : "secondary"}>
                        {t(`wallet.goals.status.${goal.status}`)}
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground mb-2">
                      {t("wallet.goals.target", {
                        amount: `${walletCurrency.toUpperCase()} ${goal.target_amount}`,
                        date: format(new Date(goal.target_date), "PP", { locale: dateLocale }),
                        relative: formatDistanceToNow(new Date(goal.target_date), { addSuffix: true, locale: dateLocale }),
                      })}
                    </p>
                    <p className="text-sm">
                      <Trans
                        i18nKey="wallet.goals.needPerMonth"
                        values={{ amount: `${walletCurrency.toUpperCase()} ${goal.monthly_needed}` }}
                        components={{ b: <span className="font-medium" /> }}
                      />
                    </p>
                  </div>
                  {goal.status === "active" && (
                    <div className="flex gap-2 ml-2">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleEdit(goal)}
                      >
                        <Pencil className="w-4 h-4" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => handleDelete(goal.id)}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Dialog */}
      <SavingsGoalDialog
        walletId={walletId}
        goalToEdit={editingGoal}
        isOpen={dialogOpen}
        onOpenChange={setDialogOpen}
        walletCurrency={walletCurrency}
      />
    </div>
  );
}
