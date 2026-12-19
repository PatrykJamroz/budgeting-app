import { cookies, headers } from "next/headers";
import { isLocale, localeCookieName, localeFromAcceptLanguage, type Locale } from "./config";

/** The request's UI language: the cookie if set, else the browser's Accept-Language. */
export async function getRequestLocale(): Promise<Locale> {
  const fromCookie = (await cookies()).get(localeCookieName)?.value;
  if (isLocale(fromCookie)) return fromCookie;
  return localeFromAcceptLanguage((await headers()).get("accept-language"));
}
