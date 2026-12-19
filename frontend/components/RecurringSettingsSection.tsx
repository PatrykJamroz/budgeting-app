"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useLocale } from "@/i18n/useLocale";
import { axiosInstance } from "@/api/axiosInstance";
import { RecurringTransaction, RecurringExecution, RecurringFrequency } from "@/models/wallets";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Edit, Trash2, History } from "lucide-react";
import { formatCurrency } from "@/lib/currency";
import { DynamicIcon } from "@/components/IconPicker";

const FREQUENCIES: RecurringFrequency[] = ["daily", "weekly", "biweekly", "monthly", "quarterly", "yearly"];

const WEEKDAYS = ["0", "1", "2", "3", "4", "5", "6"] as const;

function frequencyLabel(r: RecurringTransaction, t: TFunction): string {
  const base = t(`settings.recurring.frequency.${r.frequency}`);
  if (r.frequency === "weekly" && r.day_of_week !== null) {
    const day = WEEKDAYS[r.day_of_week];
    return t("settings.recurring.withDetail", { frequency: base, detail: t(`settings.recurring.weekdayShort.${day}`) });
  }
  if (r.frequency === "monthly" && r.day_of_month !== null) {
    const d =
      r.day_of_month === -1
        ? t("settings.recurring.lastDay")
        : t("settings.recurring.dayN", { day: r.day_of_month });
    return t("settings.recurring.withDetail", { frequency: base, detail: d });
  }
  return base;
}

export function RecurringSettingsSection() {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const [items, setItems] = useState<RecurringTransaction[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Edit dialog
  const [editingItem, setEditingItem] = useState<RecurringTransaction | null>(null);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editFrequency, setEditFrequency] = useState<RecurringFrequency>("monthly");
  const [editDayOfWeek, setEditDayOfWeek] = useState<number>(1);
  const [editDayOfMonth, setEditDayOfMonth] = useState<number>(1);
  const [editEndDate, setEditEndDate] = useState<string>("");
  const [editNote, setEditNote] = useState<string>("");
  const [isSaving, setIsSaving] = useState(false);
  const [editError, setEditError] = useState("");

  // History dialog
  const [historyItem, setHistoryItem] = useState<RecurringTransaction | null>(null);
  const [historyDialogOpen, setHistoryDialogOpen] = useState(false);
  const [executions, setExecutions] = useState<RecurringExecution[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  async function fetchItems() {
    setIsLoading(true);
    try {
      const res = await axiosInstance.get<RecurringTransaction[]>("wallets/recurring/");
      setItems(res.data);
    } catch (err) {
      console.error("Failed to fetch recurring transactions:", err);
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    fetchItems();
  }, []);

  async function handleToggleActive(item: RecurringTransaction) {
    try {
      await axiosInstance.patch(`wallets/${item.wallet}/recurring/${item.id}/`, {
        is_active: !item.is_active,
      });
      await fetchItems();
    } catch (err) {
      console.error("Failed to toggle active:", err);
    }
  }

  async function handleDelete(item: RecurringTransaction) {
    if (!confirm(t("settings.recurring.confirmDelete", { note: item.note }))) return;
    try {
      await axiosInstance.delete(`wallets/${item.wallet}/recurring/${item.id}/`);
      await fetchItems();
    } catch (err) {
      console.error("Failed to delete:", err);
    }
  }

  function handleEdit(item: RecurringTransaction) {
    setEditingItem(item);
    setEditFrequency(item.frequency);
    setEditDayOfWeek(item.day_of_week ?? 1);
    setEditDayOfMonth(item.day_of_month ?? 1);
    setEditEndDate(item.end_date ?? "");
    setEditNote(item.note);
    setEditError("");
    setEditDialogOpen(true);
  }

  async function handleSaveEdit() {
    if (!editingItem) return;
    setIsSaving(true);
    setEditError("");
    try {
      await axiosInstance.patch(`wallets/${editingItem.wallet}/recurring/${editingItem.id}/`, {
        note: editNote,
        frequency: editFrequency,
        day_of_week: editFrequency === "weekly" ? editDayOfWeek : null,
        day_of_month: editFrequency === "monthly" ? editDayOfMonth : null,
        end_date: editEndDate || null,
      });
      setEditDialogOpen(false);
      await fetchItems();
    } catch (err) {
      setEditError(t("settings.recurring.saveFailed"));
      console.error(err);
    } finally {
      setIsSaving(false);
    }
  }

  async function handleShowHistory(item: RecurringTransaction) {
    setHistoryItem(item);
    setHistoryDialogOpen(true);
    setIsLoadingHistory(true);
    try {
      const res = await axiosInstance.get<RecurringExecution[]>(
        `wallets/${item.wallet}/recurring/${item.id}/executions/`
      );
      setExecutions(res.data);
    } catch (err) {
      console.error("Failed to fetch executions:", err);
    } finally {
      setIsLoadingHistory(false);
    }
  }

  if (isLoading) {
    return <p className="text-sm text-muted-foreground py-4">{t("settings.recurring.loading")}</p>;
  }

  if (items.length === 0) {
    return (
      <div className="text-center py-12 text-muted-foreground">
        <p className="text-sm">{t("settings.recurring.empty")}</p>
        <p className="text-xs mt-1">{t("settings.recurring.emptyHint")}</p>
      </div>
    );
  }

  return (
    <>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("common.note")}</TableHead>
            <TableHead>{t("common.amount")}</TableHead>
            <TableHead>{t("settings.recurring.colFrequency")}</TableHead>
            <TableHead>{t("settings.recurring.colNext")}</TableHead>
            <TableHead>{t("settings.recurring.colRuns")}</TableHead>
            <TableHead>{t("settings.recurring.colActive")}</TableHead>
            <TableHead className="text-right">{t("settings.recurring.colActions")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => {
            const isIncome = Number(item.amount) > 0;
            return (
              <TableRow key={item.id}>
                <TableCell>
                  <div className="font-medium">{item.note}</div>
                  {item.category && (
                    <div className="flex items-center gap-1 text-xs text-muted-foreground mt-0.5">
                      <div
                        className="w-3 h-3 rounded flex items-center justify-center"
                        style={{ backgroundColor: item.category.color + "20" }}
                      >
                        <DynamicIcon
                          name={item.category.icon || "circle"}
                          className="h-2 w-2"
                          style={{ color: item.category.color }}
                        />
                      </div>
                      {item.category.name}
                    </div>
                  )}
                </TableCell>
                <TableCell className={`font-semibold ${isIncome ? "text-green-600" : "text-red-600"}`}>
                  {isIncome ? "+" : ""}{formatCurrency(item.amount, item.currency)}
                </TableCell>
                <TableCell className="text-sm">{frequencyLabel(item, t)}</TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {item.next_occurrence ?? "—"}
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">{item.execution_count}</TableCell>
                <TableCell>
                  <Switch
                    checked={item.is_active}
                    onCheckedChange={() => handleToggleActive(item)}
                  />
                </TableCell>
                <TableCell className="text-right">
                  <Button variant="ghost" size="sm" onClick={() => handleShowHistory(item)} title={t("settings.recurring.viewHistory")}>
                    <History className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => handleEdit(item)} title={t("common.edit")}>
                    <Edit className="h-4 w-4" />
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => handleDelete(item)} title={t("common.delete")}>
                    <Trash2 className="h-4 w-4 text-red-500" />
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      {/* Edit Dialog */}
      <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
        <DialogContent className="sm:max-w-[450px]">
          <DialogHeader>
            <DialogTitle>{t("settings.recurring.editTitle")}</DialogTitle>
            <DialogDescription>{t("settings.recurring.editDescription")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="edit-note">{t("common.note")}</Label>
              <Input
                id="edit-note"
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>{t("settings.recurring.frequencyLabel")}</Label>
              <Select value={editFrequency} onValueChange={(v) => setEditFrequency(v as RecurringFrequency)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FREQUENCIES.map((f) => (
                    <SelectItem key={f} value={f}>{t(`settings.recurring.frequency.${f}`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {editFrequency === "weekly" && (
              <div className="space-y-2">
                <Label>{t("settings.recurring.dayOfWeek")}</Label>
                <Select value={String(editDayOfWeek)} onValueChange={(v) => setEditDayOfWeek(Number(v))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {WEEKDAYS.map((d) => (
                      <SelectItem key={d} value={d}>{t(`settings.recurring.weekday.${d}`)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {editFrequency === "monthly" && (
              <div className="space-y-2">
                <Label>{t("settings.recurring.dayOfMonth")}</Label>
                <Select value={String(editDayOfMonth)} onValueChange={(v) => setEditDayOfMonth(Number(v))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                      <SelectItem key={d} value={String(d)}>{d}</SelectItem>
                    ))}
                    <SelectItem value="-1">{t("settings.recurring.lastDayOfMonth")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor="edit-end-date">{t("settings.recurring.endDate")}</Label>
              <Input
                id="edit-end-date"
                type="date"
                value={editEndDate}
                onChange={(e) => setEditEndDate(e.target.value)}
              />
            </div>
            {editError && (
              <div className="text-sm text-red-600 bg-red-50 p-3 rounded-md">{editError}</div>
            )}
          </div>
          <div className="flex justify-end gap-3">
            <Button variant="outline" onClick={() => setEditDialogOpen(false)}>{t("common.cancel")}</Button>
            <Button onClick={handleSaveEdit} disabled={isSaving}>
              {isSaving ? t("common.saving") : t("common.save")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* History Dialog */}
      <Dialog open={historyDialogOpen} onOpenChange={setHistoryDialogOpen}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle>{t("settings.recurring.historyTitle")}</DialogTitle>
            <DialogDescription>
              {historyItem?.note} — {historyItem && frequencyLabel(historyItem, t)}
            </DialogDescription>
          </DialogHeader>
          <div className="py-2">
            {isLoadingHistory ? (
              <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
            ) : executions.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("settings.recurring.noExecutions")}</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("settings.recurring.colScheduled")}</TableHead>
                    <TableHead>{t("settings.recurring.colExecuted")}</TableHead>
                    <TableHead className="text-right">{t("common.amount")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {executions.map((ex) => {
                    const isIncome = Number(ex.transaction.amount) > 0;
                    return (
                      <TableRow key={ex.id}>
                        <TableCell className="text-sm">{ex.scheduled_date}</TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {new Date(ex.executed_at).toLocaleDateString(locale)}
                        </TableCell>
                        <TableCell className={`text-right text-sm font-semibold ${isIncome ? "text-green-600" : "text-red-600"}`}>
                          {isIncome ? "+" : ""}{formatCurrency(ex.transaction.amount, ex.transaction.currency)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
