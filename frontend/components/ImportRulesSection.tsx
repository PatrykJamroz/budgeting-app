"use client";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Trash2 } from "lucide-react";
import { axiosInstance } from "@/api/axiosInstance";
import { Category, ImportRule } from "@/models/wallets";
import { DynamicIcon } from "@/components/IconPicker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

interface ImportRulesSectionProps {
  /** The user's categories, hidden ones included (archived ones are skipped here). */
  categories: Category[];
}

/**
 * The learned categorization rules: keyword (or another app's category name)
 * -> category. Rules come from the import review step and from "Do the same
 * for similar transactions?". Here the user can search, re-point or delete them.
 */
export function ImportRulesSection({ categories }: ImportRulesSectionProps) {
  const [rules, setRules] = useState<ImportRule[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState("");

  async function fetchRules() {
    try {
      const res = await axiosInstance.get<ImportRule[]>("wallets/import-rules/");
      setRules(res.data);
    } catch (err) {
      console.error("Failed to fetch rules:", err);
      toast.error("Could not load rules");
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    fetchRules();
  }, []);

  async function changeCategory(rule: ImportRule, categoryId: string) {
    try {
      const res = await axiosInstance.patch<ImportRule>(`wallets/import-rules/${rule.id}/`, {
        category_id: categoryId,
      });
      setRules((prev) => prev.map((r) => (r.id === rule.id ? res.data : r)));
      toast.success(`"${rule.keyword}" now goes to ${res.data.category.name}`);
    } catch (err) {
      console.error("Failed to update rule:", err);
      toast.error("Could not update the rule");
    }
  }

  async function deleteRule(rule: ImportRule) {
    try {
      await axiosInstance.delete(`wallets/import-rules/${rule.id}/`);
      setRules((prev) => prev.filter((r) => r.id !== rule.id));
      toast.success(`Forgot "${rule.keyword}"`);
    } catch (err) {
      console.error("Failed to delete rule:", err);
      toast.error("Could not delete the rule");
    }
  }

  const activeCategories = useMemo(
    () => categories.filter((c) => !c.is_archived),
    [categories]
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rules;
    return rules.filter(
      (r) => r.keyword.includes(q) || r.category.name.toLowerCase().includes(q)
    );
  }, [rules, search]);

  if (isLoading) {
    return <p className="py-8 text-center text-sm text-muted-foreground">Loading…</p>;
  }

  if (rules.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        No rules yet. They appear when you approve categories in a CSV import, or when you
        change a transaction&apos;s category and choose &ldquo;Apply&rdquo;.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <Input
        placeholder="Search keyword or category…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="max-w-sm"
      />
      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Keyword</TableHead>
              <TableHead className="w-[220px]">Category</TableHead>
              <TableHead className="w-[60px]" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((rule) => (
              <TableRow key={rule.id}>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{rule.keyword}</span>
                    {rule.match_on === "source_category" && (
                      <Badge
                        variant="outline"
                        title="Matches this category name in another app's export"
                      >
                        old category
                      </Badge>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  <Select
                    value={rule.category.id}
                    onValueChange={(v) => changeCategory(rule, v)}
                  >
                    <SelectTrigger className="h-9">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {activeCategories.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          <span className="flex items-center gap-2">
                            <DynamicIcon name={c.icon} className="h-3.5 w-3.5" />
                            {c.name}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </TableCell>
                <TableCell>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => deleteRule(rule)}
                    aria-label={`Delete rule ${rule.keyword}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">
        {rules.length} rule{rules.length === 1 ? "" : "s"}. A rule changes future imports only;
        to recategorize existing transactions, edit one and choose &ldquo;Apply&rdquo;.
      </p>
    </div>
  );
}
