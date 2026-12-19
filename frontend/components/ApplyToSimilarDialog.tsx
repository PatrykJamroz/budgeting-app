"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Trans, useTranslation } from "react-i18next";
import { axiosInstance } from "@/api/axiosInstance";
import { ApplyRuleResult } from "@/models/wallets";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

interface ApplyToSimilarDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Note of the transaction the user just recategorized. */
  note: string;
  categoryId: string;
  categoryName: string;
  /** Called after transactions changed, so the page can reload them. */
  onApplied: () => void;
}

/**
 * Offered after the user changes a transaction's category: give the same
 * category to similar transactions (whole-word keyword match on the note) and
 * remember the keyword as a rule for future CSV imports.
 */
export function ApplyToSimilarDialog({
  open,
  onOpenChange,
  note,
  categoryId,
  categoryName,
  onApplied,
}: ApplyToSimilarDialogProps) {
  const { t } = useTranslation();
  const [keyword, setKeyword] = useState("");
  const [includeCategorized, setIncludeCategorized] = useState(false);
  const [preview, setPreview] = useState<ApplyRuleResult | null>(null);
  const [isApplying, setIsApplying] = useState(false);

  // First preview: let the server guess the keyword from the note.
  useEffect(() => {
    if (!open) return;
    setKeyword("");
    setIncludeCategorized(false);
    setPreview(null);
    axiosInstance
      .post<ApplyRuleResult>("wallets/import-rules/apply/", {
        category_id: categoryId,
        note,
        dry_run: true,
      })
      .then((res) => {
        setKeyword(res.data.keyword);
        setPreview(res.data);
      })
      .catch(() => setPreview(null));
  }, [open, note, categoryId]);

  // Re-count when the user edits the keyword or the switch (debounced).
  useEffect(() => {
    if (!open || !keyword.trim()) return;
    const timer = setTimeout(() => {
      axiosInstance
        .post<ApplyRuleResult>("wallets/import-rules/apply/", {
          category_id: categoryId,
          keyword,
          include_categorized: includeCategorized,
          dry_run: true,
        })
        .then((res) => setPreview(res.data))
        .catch(() => setPreview(null));
    }, 300);
    return () => clearTimeout(timer);
  }, [open, keyword, includeCategorized, categoryId]);

  async function handleApply() {
    if (!keyword.trim()) return;
    setIsApplying(true);
    try {
      const res = await axiosInstance.post<ApplyRuleResult>("wallets/import-rules/apply/", {
        category_id: categoryId,
        keyword,
        include_categorized: includeCategorized,
      });
      toast.success(
        res.data.updated > 0
          ? t("wallet.similar.moved", { count: res.data.updated, category: categoryName })
          : t("wallet.similar.ruleSaved", { keyword: res.data.keyword, category: categoryName })
      );
      if (res.data.updated > 0) onApplied();
      onOpenChange(false);
    } catch (err) {
      console.error("Failed to apply rule:", err);
      toast.error(t("wallet.similar.applyFailed"));
    } finally {
      setIsApplying(false);
    }
  }

  const matched = preview?.matched ?? 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{t("wallet.similar.title")}</DialogTitle>
          <DialogDescription>
            <Trans
              i18nKey="wallet.similar.description"
              values={{ category: categoryName }}
              components={{ b: <span className="font-medium text-foreground" /> }}
            />
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="apply-keyword">{t("wallet.similar.keyword")}</Label>
            <Input
              id="apply-keyword"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder={t("wallet.similar.keywordPlaceholder")}
              autoFocus
            />
            <p className="text-xs text-muted-foreground">
              {t("wallet.similar.wholeWords")}
            </p>
          </div>

          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="apply-include" className="font-normal">
              {t("wallet.similar.includeCategorized")}
            </Label>
            <Switch
              id="apply-include"
              checked={includeCategorized}
              onCheckedChange={setIncludeCategorized}
            />
          </div>

          <div className="rounded-md bg-muted p-3 text-sm">
            {preview === null ? (
              <span className="text-muted-foreground">{t("wallet.similar.counting")}</span>
            ) : matched === 0 ? (
              <span className="text-muted-foreground">
                {t("wallet.similar.noMatch")}
              </span>
            ) : (
              <>
                <p>
                  {t("wallet.similar.willChange", { count: matched })}
                </p>
                <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                  {preview.samples.map((s, i) => (
                    <li key={i} className="truncate">{s}</li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isApplying}>
            {t("wallet.similar.notNow")}
          </Button>
          <Button onClick={handleApply} disabled={isApplying || !keyword.trim()}>
            {isApplying
              ? t("common.saving")
              : matched > 0
                ? t("wallet.similar.applyAndRemember", { count: matched })
                : t("wallet.similar.remember")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
