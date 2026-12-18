"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { axiosInstance } from "@/api/axiosInstance";
import { toast } from "sonner";
import ProtectedRoute from "@/components/ProtectedRoute";
import { AppShell, Panel, PanelHeader } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ArrowLeft, Plus, Pencil, Trash2, Eye, EyeOff } from "lucide-react";
import { Category, Tag } from "@/models/wallets";
import { IconPicker, DynamicIcon } from "@/components/IconPicker";
import { ColorPicker } from "@/components/ColorPicker";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RecurringSettingsSection } from "@/components/RecurringSettingsSection";
import { ImportRulesSection } from "@/components/ImportRulesSection";

export default function SettingsPage() {
  const router = useRouter();
  const [categories, setCategories] = useState<Category[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Category dialog state
  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [categoryName, setCategoryName] = useState("");
  const [categoryIcon, setCategoryIcon] = useState("");
  const [categoryColor, setCategoryColor] = useState("#6B7280");
  const [isSavingCategory, setIsSavingCategory] = useState(false);
  const [categoryError, setCategoryError] = useState("");

  // Tag dialog state
  const [tagDialogOpen, setTagDialogOpen] = useState(false);
  const [editingTag, setEditingTag] = useState<Tag | null>(null);
  const [tagName, setTagName] = useState("");
  const [tagIcon, setTagIcon] = useState("");
  const [tagColor, setTagColor] = useState("#3B82F6");
  const [isSavingTag, setIsSavingTag] = useState(false);
  const [tagError, setTagError] = useState("");

  async function fetchCategories() {
    try {
      // Include hidden categories for settings management
      const response = await axiosInstance.get<Category[]>("wallets/categories/?include_hidden=true");
      setCategories(response.data);
    } catch (error) {
      console.error("Failed to fetch categories:", error);
    }
  }

  async function fetchTags() {
    try {
      // Include hidden tags for settings management
      const response = await axiosInstance.get<Tag[]>("wallets/tags/?include_hidden=true");
      setTags(response.data);
    } catch (error) {
      console.error("Failed to fetch tags:", error);
    }
  }

  async function loadData() {
    setIsLoading(true);
    await Promise.all([fetchCategories(), fetchTags()]);
    setIsLoading(false);
  }

  useEffect(() => {
    loadData();
  }, []);

  function handleAddCategory() {
    setEditingCategory(null);
    setCategoryName("");
    setCategoryIcon("");
    setCategoryColor("#6B7280");
    setCategoryError("");
    setCategoryDialogOpen(true);
  }

  function handleEditCategory(category: Category) {
    setEditingCategory(category);
    setCategoryName(category.name);
    setCategoryIcon(category.icon || "");
    setCategoryColor(category.color || "#6B7280");
    setCategoryError("");
    setCategoryDialogOpen(true);
  }

  async function handleToggleCategoryVisibility(category: Category) {
    try {
      await axiosInstance.patch(`wallets/categories/${category.id}/`, {
        is_visible: !category.is_visible,
      });
      await fetchCategories();
      toast.success("Saved");
    } catch (error) {
      console.error("Failed to toggle visibility:", error);
      toast.error("Something went wrong");
    }
  }

  async function handleDeleteCategory(category: Category) {
    if (!confirm(`Are you sure you want to delete "${category.name}"? This will archive the category.`)) {
      return;
    }

    try {
      await axiosInstance.delete(`wallets/categories/${category.id}/`);
      await fetchCategories();
      toast.success("Deleted");
    } catch (error) {
      console.error("Failed to delete category:", error);
      toast.error("Something went wrong");
    }
  }

  async function handleSaveCategory() {
    if (!categoryName.trim()) {
      setCategoryError("Category name is required");
      return;
    }

    setIsSavingCategory(true);
    setCategoryError("");

    try {
      const data = {
        name: categoryName.trim(),
        icon: categoryIcon,
        color: categoryColor,
      };

      if (editingCategory) {
        const changed: Partial<typeof data> = {};
        if (data.name !== editingCategory.name) changed.name = data.name;
        if (data.icon !== (editingCategory.icon || "")) changed.icon = data.icon;
        if (data.color !== (editingCategory.color || "#6B7280")) changed.color = data.color;
        await axiosInstance.patch(`wallets/categories/${editingCategory.id}/`, changed);
      } else {
        await axiosInstance.post("wallets/categories/", data);
      }
      setCategoryDialogOpen(false);
      await fetchCategories();
      toast.success("Saved");
    } catch (error) {
      console.error("Failed to save category:", error);
      setCategoryError("Failed to save category. Please try again.");
      toast.error("Something went wrong");
    } finally {
      setIsSavingCategory(false);
    }
  }

  // Tag functions
  function handleAddTag() {
    setEditingTag(null);
    setTagName("");
    setTagIcon("");
    setTagColor("#3B82F6");
    setTagError("");
    setTagDialogOpen(true);
  }

  function handleEditTag(tag: Tag) {
    setEditingTag(tag);
    setTagName(tag.name);
    setTagIcon(tag.icon || "");
    setTagColor(tag.color || "#3B82F6");
    setTagError("");
    setTagDialogOpen(true);
  }

  async function handleToggleTagVisibility(tag: Tag) {
    try {
      await axiosInstance.patch(`wallets/tags/${tag.id}/`, {
        is_visible: !tag.is_visible,
      });
      await fetchTags();
      toast.success("Saved");
    } catch (error) {
      console.error("Failed to toggle visibility:", error);
      toast.error("Something went wrong");
    }
  }

  async function handleDeleteTag(tag: Tag) {
    if (!confirm(`Are you sure you want to delete "${tag.name}"?`)) {
      return;
    }

    try {
      await axiosInstance.delete(`wallets/tags/${tag.id}/`);
      await fetchTags();
      toast.success("Deleted");
    } catch (error) {
      console.error("Failed to delete tag:", error);
      toast.error("Something went wrong");
    }
  }

  async function handleSaveTag() {
    if (!tagName.trim()) {
      setTagError("Tag name is required");
      return;
    }

    setIsSavingTag(true);
    setTagError("");

    try {
      const data = {
        name: tagName.trim(),
        icon: tagIcon,
        color: tagColor,
      };

      if (editingTag) {
        const changed: Partial<typeof data> = {};
        if (data.name !== editingTag.name) changed.name = data.name;
        if (data.icon !== (editingTag.icon || "")) changed.icon = data.icon;
        if (data.color !== (editingTag.color || "#3B82F6")) changed.color = data.color;
        await axiosInstance.patch(`wallets/tags/${editingTag.id}/`, changed);
      } else {
        await axiosInstance.post("wallets/tags/", data);
      }
      setTagDialogOpen(false);
      await fetchTags();
      toast.success("Saved");
    } catch (error) {
      console.error("Failed to save tag:", error);
      setTagError("Failed to save tag. Please try again.");
      toast.error("Something went wrong");
    } finally {
      setIsSavingTag(false);
    }
  }

  const tabClass =
    "w-full justify-start rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground data-[state=active]:bg-white data-[state=active]:text-foreground data-[state=active]:shadow-none data-[state=active]:ring-1 data-[state=active]:ring-border";

  return (
    <ProtectedRoute>
      <AppShell
        left={
          <>
            <Button
              variant="outline"
              onClick={() => (window.history.length > 1 ? router.back() : router.push("/dashboard"))}
            >
              <ArrowLeft className="mr-1.5 h-4 w-4" /> Back
            </Button>
            <h1 className="text-base font-bold">Settings</h1>
          </>
        }
      >
        <Tabs defaultValue="categories" orientation="vertical" className="flex items-start gap-5">
          <TabsList className="flex h-auto w-52 shrink-0 flex-col items-stretch gap-1 bg-transparent p-0">
            <TabsTrigger value="categories" className={tabClass}>Categories</TabsTrigger>
            <TabsTrigger value="tags" className={tabClass}>Tags</TabsTrigger>
            <TabsTrigger value="recurring" className={tabClass}>Recurring</TabsTrigger>
            <TabsTrigger value="rules" className={tabClass}>Rules</TabsTrigger>
          </TabsList>

          <div className="min-w-0 flex-1">
            <TabsContent value="categories" className="mt-0">
              <Panel className="overflow-hidden">
                <PanelHeader
                  title="Categories"
                  note="Hidden ones stay on old entries but leave the pickers."
                  actions={
                    <Button size="sm" onClick={handleAddCategory}>
                      <Plus className="mr-1.5 h-4 w-4" /> Add category
                    </Button>
                  }
                />
                <LabelList
                  loading={isLoading}
                  items={categories}
                  fallbackIcon="circle"
                  emptyText="No categories yet. Add one to sort your entries."
                  onToggle={handleToggleCategoryVisibility}
                  onEdit={handleEditCategory}
                  onDelete={handleDeleteCategory}
                />
              </Panel>
            </TabsContent>

            <TabsContent value="tags" className="mt-0">
              <Panel className="overflow-hidden">
                <PanelHeader
                  title="Tags"
                  note="An entry can have many tags."
                  actions={
                    <Button size="sm" onClick={handleAddTag}>
                      <Plus className="mr-1.5 h-4 w-4" /> Add tag
                    </Button>
                  }
                />
                <LabelList
                  loading={isLoading}
                  items={tags}
                  fallbackIcon="tag"
                  emptyText="No tags yet. Type #name in an entry to make one."
                  onToggle={handleToggleTagVisibility}
                  onEdit={handleEditTag}
                  onDelete={handleDeleteTag}
                />
              </Panel>
            </TabsContent>

            <TabsContent value="recurring" className="mt-0">
              <Panel className="overflow-hidden">
                <PanelHeader title="Recurring transactions" />
                <p className="px-5 pt-3 text-muted-foreground">
                  Templates that add entries on a schedule.
                </p>
                <div className="px-5 pb-4">
                  <RecurringSettingsSection />
                </div>
              </Panel>
            </TabsContent>

            <TabsContent value="rules" className="mt-0">
              <Panel className="overflow-hidden">
                <PanelHeader title="Category rules" />
                <p className="px-5 pt-3 text-muted-foreground">
                  What the app learned from you. An entry or an imported row whose text contains a keyword gets that
                  category.
                </p>
                <div className="px-5 py-4">
                  <ImportRulesSection categories={categories} />
                </div>
              </Panel>
            </TabsContent>
          </div>
        </Tabs>
      </AppShell>

      {/* Category Dialog */}
      <Dialog open={categoryDialogOpen} onOpenChange={setCategoryDialogOpen}>
        <DialogContent className="sm:max-w-[450px]">
          <DialogHeader>
            <DialogTitle>
              {editingCategory ? "Edit Category" : "Add Category"}
            </DialogTitle>
            <DialogDescription>
              {editingCategory
                ? "Update the category details."
                : "Create a new category for your transactions."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="category-name">Name</Label>
              <Input
                id="category-name"
                placeholder="e.g., Groceries, Entertainment"
                value={categoryName}
                onChange={(e) => setCategoryName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    handleSaveCategory();
                  }
                }}
                disabled={isSavingCategory}
              />
            </div>

            <div className="space-y-2">
              <Label>Icon</Label>
              <IconPicker
                value={categoryIcon}
                onChange={setCategoryIcon}
                disabled={isSavingCategory}
              />
            </div>

            <div className="space-y-2">
              <Label>Color</Label>
              <ColorPicker
                value={categoryColor}
                onChange={setCategoryColor}
                disabled={isSavingCategory}
              />
            </div>

            {categoryError && (
              <div className="text-sm text-red-600 bg-red-50 p-3 rounded-md">
                {categoryError}
              </div>
            )}
          </div>
          <div className="flex justify-end gap-3">
            <Button
              variant="outline"
              onClick={() => setCategoryDialogOpen(false)}
              disabled={isSavingCategory}
            >
              Cancel
            </Button>
            <Button onClick={handleSaveCategory} disabled={isSavingCategory}>
              {isSavingCategory ? "Saving..." : editingCategory ? "Update" : "Create"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Tag Dialog */}
      <Dialog open={tagDialogOpen} onOpenChange={setTagDialogOpen}>
        <DialogContent className="sm:max-w-[450px]">
          <DialogHeader>
            <DialogTitle>
              {editingTag ? "Edit Tag" : "Add Tag"}
            </DialogTitle>
            <DialogDescription>
              {editingTag
                ? "Update the tag details."
                : "Create a new tag for your transactions."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="tag-name">Name</Label>
              <Input
                id="tag-name"
                placeholder="e.g., vacation, recurring"
                value={tagName}
                onChange={(e) => setTagName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    handleSaveTag();
                  }
                }}
                disabled={isSavingTag}
              />
            </div>

            <div className="space-y-2">
              <Label>Icon</Label>
              <IconPicker
                value={tagIcon}
                onChange={setTagIcon}
                disabled={isSavingTag}
              />
            </div>

            <div className="space-y-2">
              <Label>Color</Label>
              <ColorPicker
                value={tagColor}
                onChange={setTagColor}
                disabled={isSavingTag}
              />
            </div>

            {tagError && (
              <div className="text-sm text-red-600 bg-red-50 p-3 rounded-md">
                {tagError}
              </div>
            )}
          </div>
          <div className="flex justify-end gap-3">
            <Button
              variant="outline"
              onClick={() => setTagDialogOpen(false)}
              disabled={isSavingTag}
            >
              Cancel
            </Button>
            <Button onClick={handleSaveTag} disabled={isSavingTag}>
              {isSavingTag ? "Saving..." : editingTag ? "Update" : "Create"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </ProtectedRoute>
  );
}

type LabelItem = { id: string; name: string; icon?: string | null; color?: string | null; is_visible: boolean };

/** Categories or tags as rows: icon, name, and show / edit / delete buttons. */
function LabelList<T extends LabelItem>({
  loading,
  items,
  fallbackIcon,
  emptyText,
  onToggle,
  onEdit,
  onDelete,
}: {
  loading: boolean;
  items: T[];
  fallbackIcon: string;
  emptyText: string;
  onToggle: (item: T) => void;
  onEdit: (item: T) => void;
  onDelete: (item: T) => void;
}) {
  if (loading) return <p className="px-5 py-10 text-center text-muted-foreground">Loading…</p>;
  if (items.length === 0) return <p className="px-5 py-10 text-center text-muted-foreground">{emptyText}</p>;
  return (
    <ul>
      {items.map((item) => {
        const color = item.color || "#6B7280";
        return (
          <li key={item.id} className="flex items-center gap-3 border-t px-5 py-2 first:border-t-0 hover:bg-muted/40">
            <span
              className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${item.is_visible ? "" : "opacity-50"}`}
              style={{ backgroundColor: color + "20", color }}
            >
              <DynamicIcon name={item.icon || fallbackIcon} className="h-4 w-4" />
            </span>
            <span className={`min-w-0 flex-1 truncate font-medium ${item.is_visible ? "" : "text-muted-foreground"}`}>
              {item.name}
            </span>
            {!item.is_visible && <span className="text-xs text-muted-foreground">Hidden</span>}
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={() => onToggle(item)}
              aria-label={item.is_visible ? `Hide ${item.name}` : `Show ${item.name}`}
              title={item.is_visible ? "Hide from pickers" : "Show in pickers"}
            >
              {item.is_visible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4 text-muted-foreground" />}
            </Button>
            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => onEdit(item)} aria-label={`Edit ${item.name}`}>
              <Pencil className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-muted-foreground hover:text-red-600"
              onClick={() => onDelete(item)}
              aria-label={`Delete ${item.name}`}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
