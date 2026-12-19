"use client";

/**
 * Money assistant: an "Ask AI" button for the top bar that opens a chat panel.
 * The backend (POST /api/ai/chat/) sends Claude a summary of the user's
 * wallets with each question. With `walletId`, only that wallet is described.
 * The chat lives in sessionStorage, per scope, until the tab closes.
 */

import React, { useEffect, useRef, useState } from "react";
import axios from "axios";
import { Loader2, RotateCcw, Send, Sparkles } from "lucide-react";
import { askAssistant, ChatMessage } from "@/api/ai";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

const STARTERS = [
  "general.ai.starters.whereMoneyGoes",
  "general.ai.starters.saveMore",
  "general.ai.starters.compareMonths",
  "general.ai.starters.spendingGrew",
] as const;

function errorText(err: unknown, t: TFunction): string {
  if (axios.isAxiosError(err)) {
    if (err.response?.status === 429) return t("general.ai.quotaUsed");
    if (err.response?.status === 503) return t("general.ai.unavailable");
    const detail = (err.response?.data as { detail?: string } | undefined)?.detail;
    if (detail) return detail;
  }
  return t("general.ai.genericError");
}

export function AIAssistant({ walletId, walletName }: { walletId?: string; walletName?: string }) {
  const { t } = useTranslation();
  const storageKey = `ai-chat:${walletId ?? "all"}`;
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      setMessages(saved ? JSON.parse(saved) : []);
    } catch {
      setMessages([]);
    }
  }, [storageKey]);

  useEffect(() => {
    sessionStorage.setItem(storageKey, JSON.stringify(messages));
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, storageKey]);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 50);
  }, [open]);

  const send = async (text: string) => {
    const question = text.trim();
    if (!question || loading) return;
    const next: ChatMessage[] = [...messages, { role: "user", content: question }];
    setMessages(next);
    setInput("");
    setError(null);
    setLoading(true);
    try {
      const res = await askAssistant(next, walletId);
      setMessages([...next, { role: "assistant", content: res.data.reply }]);
      const w = res.data.usage_warning;
      setWarning(w ? t("general.ai.quotaWarning", { percent: w.percent_used }) : null);
    } catch (err) {
      // Take the question back out, so the history keeps alternating.
      setMessages(messages);
      setInput(question);
      setError(errorText(err, t));
    } finally {
      setLoading(false);
    }
  };

  const reset = () => {
    setMessages([]);
    setError(null);
  };

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Sparkles className="mr-1.5 h-4 w-4 text-[#2F7D5B]" /> {t("general.ai.button")}
      </Button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-md">
          <SheetHeader className="border-b px-5 py-4 text-left">
            <SheetTitle className="flex items-center gap-2 text-base">
              <Sparkles className="h-4 w-4 text-[#2F7D5B]" /> {t("general.ai.title")}
            </SheetTitle>
            <SheetDescription className="text-xs">
              {walletName ? t("general.ai.scopeWallet", { name: walletName }) : t("general.ai.scopeAll")}
            </SheetDescription>
          </SheetHeader>

          <div className="flex-1 space-y-3 overflow-y-auto bg-[#F5F4EF] px-4 py-4 text-sm">
            {messages.length === 0 && (
              <div className="space-y-2">
                <p className="text-muted-foreground">{t("general.ai.intro")}</p>
                {STARTERS.map((key) => t(key)).map((s) => (
                  <button
                    key={s}
                    onClick={() => send(s)}
                    disabled={loading}
                    className="block w-full rounded-xl border bg-white px-3 py-2 text-left hover:border-[#2F7D5B] disabled:opacity-50"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}

            {messages.map((m, i) => (
              <div key={i} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
                <div
                  className={cn(
                    "max-w-[88%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 leading-relaxed",
                    m.role === "user" ? "bg-[#2F7D5B] text-white" : "border bg-white"
                  )}
                >
                  {m.content}
                </div>
              </div>
            ))}

            {loading && (
              <div className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> {t("general.ai.thinking")}
              </div>
            )}
            {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-red-700">{error}</p>}
            <div ref={endRef} />
          </div>

          <form
            className="border-t bg-white p-3"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            {warning && <p className="mb-2 text-xs text-amber-700">{warning}</p>}
            <div className="flex items-end gap-2">
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send(input);
                  }
                }}
                rows={2}
                maxLength={2000}
                placeholder={t("general.ai.placeholder")}
                className="min-h-[44px] flex-1 resize-none rounded-xl border px-3 py-2 text-sm outline-none focus:border-[#2F7D5B]"
              />
              <div className="flex flex-col gap-1">
                <Button type="submit" size="icon" disabled={loading || !input.trim()} aria-label={t("general.ai.send")}>
                  <Send className="h-4 w-4" />
                </Button>
                {messages.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={reset}
                    disabled={loading}
                    aria-label={t("general.ai.newChat")}
                    title={t("general.ai.newChat")}
                  >
                    <RotateCcw className="h-4 w-4" />
                  </Button>
                )}
              </div>
            </div>
          </form>
        </SheetContent>
      </Sheet>
    </>
  );
}
