import { axiosInstance } from "@/api/axiosInstance";
import { ImportCategorizeResponse } from "@/models/wallets";

export interface CategorySuggestion {
  id: string;
  name: string;
}

export interface CategorizeResponse {
  suggestion: CategorySuggestion | null;
  usage_warning: { percent_used: number; threshold: number } | null;
}

export const categorizeNote = (note: string) =>
  axiosInstance.post<CategorizeResponse>("wallets/categorize/", { note });

// AI auto-categorization for CSV import. `formData` carries file, column_mapping,
// amount_config, and filters — the same shape the execute step builds.
export const suggestImportCategories = (walletId: string, formData: FormData) =>
  axiosInstance.post<ImportCategorizeResponse>(
    `wallets/${walletId}/import/categorize/`,
    formData,
    { headers: { "Content-Type": "multipart/form-data" } }
  );

// Money assistant chat. The browser keeps the history and sends it each time.
export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ChatResponse {
  reply: string;
  usage_warning: { percent_used: number; threshold: number } | null;
}

export const askAssistant = (messages: ChatMessage[], walletId?: string) =>
  axiosInstance.post<ChatResponse>("ai/chat/", {
    messages,
    ...(walletId ? { wallet_id: walletId } : {}),
  });
