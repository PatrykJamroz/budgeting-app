"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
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
          ? `Moved ${res.data.updated} transaction${res.data.updated === 1 ? "" : "s"} to ${categoryName}. Rule saved.`
          : `Rule saved: "${res.data.keyword}" goes to ${categoryName}.`
      );
      if (res.data.updated > 0) onApplied();
      onOpenChange(false);
    } catch (err) {
      console.error("Failed to apply rule:", err);
      toast.error("Could not apply the rule");
    } finally {
      setIsApplying(false);
    }
  }

  const matched = preview?.matched ?? 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>Do the same for similar transactions?</DialogTitle>
          <DialogDescription>
            Transactions whose note contains the keyword go to{" "}
            <span className="font-medium text-foreground">{categoryName}</span>. The keyword is
            also remembered for future imports.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="apply-keyword">Keyword</Label>
            <Input
              id="apply-keyword"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="e.g. biedronka"
              autoFocus
            />
            <p className="text-xs text-muted-foreground">
              Matches whole words only: &ldquo;dom&rdquo; does not match &ldquo;domestos&rdquo;.
            </p>
          </div>

          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="apply-include" className="font-normal">
              Also change transactions that already have a category
            </Label>
            <Switch
              id="apply-include"
              checked={includeCategorized}
              onCheckedChange={setIncludeCategorized}
            />
          </div>

          <div className="rounded-md bg-muted p-3 text-sm">
            {preview === null ? (
              <span className="text-muted-foreground">Counting…</span>
            ) : matched === 0 ? (
              <span className="text-muted-foreground">
                No other transactions match. The rule still helps future imports.
              </span>
            ) : (
              <>
                <p>
                  {matched} transaction{matched === 1 ? "" : "s"} will change, for example:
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
            Not now
          </Button>
          <Button onClick={handleApply} disabled={isApplying || !keyword.trim()}>
            {isApplying
              ? "Saving…"
              : matched > 0
                ? `Apply to ${matched} and remember`
                : "Remember"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
