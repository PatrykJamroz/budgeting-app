/**
 * Parser for the catch-up screen's one-line entry:
 *
 *   <amount> [category] [note] [#tag ...] [!]
 *
 * - The amount comes first. A plain number is an expense; "+" makes it income.
 *   Both "23,50" and "23.50" work.
 * - After the amount, the longest category name that the text starts with is
 *   the category ("23,50 eating out pizza" -> Eating out, note "pizza").
 * - Otherwise the text is the note, and the user's learned text rules pick the
 *   category, with the same whole-word matching as the backend import.
 * - "#word" is a tag, "!" flags the expense as money expected back.
 *
 * Pure functions only, so they can be tested without React.
 */
import type { Category, ImportRule, Tag } from "@/models/wallets";

export interface ParsedEntry {
  amount: number | null; // signed: negative = expense
  categoryId: string | null;
  categoryFrom: "typed" | "rule" | null;
  note: string;
  tagNames: string[];
  expectBack: boolean;
  /** What the last, unfinished word is being typed as, for suggestions. */
  typing: "category" | "tag" | null;
  prefix: string;
}

export interface Suggestion {
  kind: "category" | "tag";
  label: string;
  value: string; // the text that replaces the word being typed
  color: string;
  isNew: boolean;
}

const AMOUNT = /^\+?\d+(?:[.,]\d{1,2})?$/;

/** Same folding as the backend's _match_text(): lowercase, single spaces. */
export function foldText(text: string): string {
  return text.replace(/[\s|]+/g, " ").trim().toLowerCase();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Category id of the most specific text rule whose keyword is in note as
 * whole words ("dom" does not match "domestos"), or null.
 */
export function matchRule(note: string, rules: ImportRule[]): string | null {
  const haystack = foldText(note);
  if (!haystack) return null;
  const textRules = rules
    .filter((r) => r.match_on === "text" && foldText(r.keyword))
    .sort((a, b) => foldText(b.keyword).length - foldText(a.keyword).length);
  for (const rule of textRules) {
    const kw = escapeRegExp(foldText(rule.keyword));
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${kw}(?![\\p{L}\\p{N}_])`, "u");
    if (pattern.test(haystack)) return rule.category.id;
  }
  return null;
}

export function parseEntry(
  text: string,
  categories: Category[],
  rules: ImportRule[]
): ParsedEntry {
  const out: ParsedEntry = {
    amount: null,
    categoryId: null,
    categoryFrom: null,
    note: "",
    tagNames: [],
    expectBack: false,
    typing: null,
    prefix: "",
  };
  const trimmedStart = text.replace(/^\s+/, "");
  if (!trimmedStart) return out;

  const trailingSpace = /\s$/.test(text);
  const words = trimmedStart.split(/\s+/).filter(Boolean);
  const lastWord = trailingSpace ? "" : words[words.length - 1];

  let rest = words;
  if (AMOUNT.test(words[0])) {
    const income = words[0].startsWith("+");
    const value = parseFloat(words[0].replace("+", "").replace(",", "."));
    out.amount = income ? value : -value;
    rest = words.slice(1);
  } else if (words[0] === "+") {
    rest = words.slice(1);
  } else {
    return out; // no amount yet: nothing else is read
  }

  const body: string[] = [];
  for (const word of rest) {
    if (word === "!") out.expectBack = true;
    else if (word.startsWith("#")) {
      if (word.length > 1) out.tagNames.push(word.slice(1));
    } else body.push(word);
  }

  if (lastWord.startsWith("#")) {
    out.typing = "tag";
    out.prefix = lastWord.slice(1).toLowerCase();
  }

  const joined = body.join(" ");
  const lower = joined.toLowerCase();
  let best: Category | null = null;
  for (const c of categories) {
    const name = c.name.toLowerCase();
    if ((lower === name || lower.startsWith(name + " ")) && (!best || name.length > best.name.length)) {
      best = c;
    }
  }

  if (best) {
    out.categoryId = best.id;
    out.categoryFrom = "typed";
    out.note = joined.slice(best.name.length).trim();
  } else {
    out.note = joined;
    // One word right after the amount, still being typed: maybe a category.
    if (!out.typing && body.length === 1 && !trailingSpace && rest[rest.length - 1] === body[0]) {
      out.typing = "category";
      out.prefix = body[0].toLowerCase();
    }
    const ruled = matchRule(joined, rules);
    if (ruled) {
      out.categoryId = ruled;
      out.categoryFrom = "rule";
    }
  }

  if (out.note) out.note = out.note.charAt(0).toUpperCase() + out.note.slice(1);
  return out;
}

export function suggestionsFor(
  parsed: ParsedEntry,
  categories: Category[],
  tags: Tag[],
  limit = 6
): Suggestion[] {
  if (parsed.typing === "category" && parsed.amount !== null && parsed.prefix) {
    const p = parsed.prefix;
    return categories
      .filter((c) => {
        const name = c.name.toLowerCase();
        return name.startsWith(p) || name.includes(" " + p);
      })
      .sort((a, b) => Number(!a.name.toLowerCase().startsWith(p)) - Number(!b.name.toLowerCase().startsWith(p)))
      .slice(0, limit)
      .map((c) => ({ kind: "category", label: c.name, value: c.name, color: c.color, isNew: false }));
  }
  if (parsed.typing === "tag") {
    const p = parsed.prefix;
    const found: Suggestion[] = tags
      .filter((t) => t.name.toLowerCase().startsWith(p))
      .slice(0, limit)
      .map((t) => ({ kind: "tag", label: "#" + t.name, value: "#" + t.name, color: t.color, isNew: false }));
    if (p && !tags.some((t) => t.name.toLowerCase() === p)) {
      found.push({ kind: "tag", label: "#" + p, value: "#" + p, color: "#9CA3AF", isNew: true });
    }
    return found.slice(0, limit);
  }
  return [];
}

/** Replace the word being typed with the suggestion, plus a space. */
export function applySuggestion(text: string, s: Suggestion): string {
  return text.replace(/\S*$/, "") + s.value + " ";
}
