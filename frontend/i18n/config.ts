export type Locale = "en" | "pl";

export const locales: readonly Locale[] = ["en", "pl"];
export const defaultLocale: Locale = "en";

/** Cookie holding the chosen UI language (read by the root layout on the server). */
export const localeCookieName = "locale";

export const localeNames: Record<Locale, string> = {
  en: "English",
  pl: "Polski",
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (locales as readonly string[]).includes(value);
}

/** Picks the first supported language from an Accept-Language header. */
export function localeFromAcceptLanguage(header: string | null | undefined): Locale {
  for (const part of (header ?? "").split(",")) {
    const lang = part.split(";")[0].trim().slice(0, 2).toLowerCase();
    if (isLocale(lang)) return lang;
  }
  return defaultLocale;
}
