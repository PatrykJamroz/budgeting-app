/**
 * Formats a Date using its local calendar date (year-month-day), not UTC.
 *
 * `date.toISOString().split("T")[0]` is a common but incorrect shortcut: it
 * converts to UTC first, so for users east of UTC (e.g. UTC+2), anything
 * before 2am/3am local time gets stamped with *yesterday's* date. This
 * helper reads the local year/month/day directly instead.
 */
export function formatDateForAPI(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// Helpers for plain "YYYY-MM-DD" day strings. The API stores a transaction's
// date as midnight UTC, so the first 10 characters of its ISO date are the day.

// Labels follow the UI language: pass `locale` from useLocale().

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Short weekday of a "YYYY-MM-DD" day: "Tue" / "Wt". */
export function weekdayShort(day: string, locale = "en"): string {
  const name = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" })
    .format(new Date(day + "T00:00:00Z"))
    .replace(/\.$/, "");
  return capitalize(name);
}

/** Month name for month index 0-11: "December" / "Grudzień". */
export function monthName(monthIndex: number, locale = "en"): string {
  const name = new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" })
    .format(new Date(Date.UTC(2000, monthIndex, 1)));
  return capitalize(name);
}

/** "December 2026" / "Grudzień 2026"; monthIndex is 0-11. */
export function monthYearLabel(year: number, monthIndex: number, locale = "en"): string {
  return `${monthName(monthIndex, locale)} ${year}`;
}

/** "Dec 2026" / "Gru 2026"; monthIndex is 0-11. */
export function shortMonthYearLabel(year: number, monthIndex: number, locale = "en"): string {
  const name = new Intl.DateTimeFormat(locale, { month: "short", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, monthIndex, 1)))
    .replace(/\.$/, "");
  return `${capitalize(name)} ${year}`;
}

export function addDays(day: string, n: number): string {
  const d = new Date(day + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "Tue 10.11" / "Wt 10.11" */
export function dayLabel(day: string, locale = "en"): string {
  return `${weekdayShort(day, locale)} ${day.slice(8, 10)}.${day.slice(5, 7)}`;
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);
}

export function monthFirst(day: string): string {
  return day.slice(0, 7) + "-01";
}

export function monthLast(day: string): string {
  const d = new Date(monthFirst(day) + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return d.toISOString().slice(0, 10);
}

/** Same day of the month n months away, clamped to that month's length. */
export function shiftMonth(day: string, n: number): string {
  const d = new Date(monthFirst(day) + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + n);
  const first = d.toISOString().slice(0, 10);
  const candidate = first.slice(0, 8) + day.slice(8, 10);
  const last = monthLast(first);
  return candidate > last ? last : candidate;
}

/** "14.11", "14.11.26" or "14.11.2026" -> "2026-11-14"; null if not a real date. */
export function parseTypedDate(text: string, fallbackYear: string): string | null {
  const m = text.trim().match(/^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2}|\d{4}))?$/);
  if (!m) return null;
  const year = m[3] ? (m[3].length === 2 ? "20" + m[3] : m[3]) : fallbackYear;
  const iso = `${year}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  const check = new Date(iso + "T00:00:00Z");
  return !isNaN(check.getTime()) && check.toISOString().slice(0, 10) === iso ? iso : null;
}
