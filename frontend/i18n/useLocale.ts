"use client";

import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { defaultLocale, isLocale, localeCookieName, type Locale } from "./config";

/** The active UI language, and a setter that remembers it in a cookie for a year. */
export function useLocale(): { locale: Locale; setLocale: (locale: Locale) => void } {
  const { i18n } = useTranslation();
  const locale = isLocale(i18n.language) ? i18n.language : defaultLocale;
  const setLocale = useCallback(
    (next: Locale) => {
      document.cookie = `${localeCookieName}=${next}; path=/; max-age=31536000; samesite=lax`;
      i18n.changeLanguage(next);
    },
    [i18n],
  );
  return { locale, setLocale };
}
