// Pure, client-safe India time helpers. Indian gyms run on IST (UTC+05:30).

export const IST_TIMEZONE = "Asia/Kolkata";
export const IST_OFFSET_MINUTES = 330;
const DAY_MS = 24 * 60 * 60 * 1000;

const istKeyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: IST_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Calendar date in India, "YYYY-MM-DD". */
export function istDateKey(date: Date): string {
  return istKeyFormatter.format(date);
}

/** Whole calendar days (IST) from `from` to `to`; positive when `to` is later. */
export function istDayDiff(from: Date, to: Date): number {
  const a = Date.parse(`${istDateKey(from)}T00:00:00Z`);
  const b = Date.parse(`${istDateKey(to)}T00:00:00Z`);
  return Math.round((b - a) / DAY_MS);
}

/** Hour of day (0–23) in IST. */
export function istHour(date: Date): number {
  return new Date(date.getTime() + IST_OFFSET_MINUTES * 60_000).getUTCHours();
}

/** Parses a device-local "YYYY-MM-DD HH:mm:ss" (IST) timestamp. */
export function parseIstTimestamp(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s = "00"] = m;
  const date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}+05:30`);
  return Number.isNaN(date.getTime()) ? null : date;
}

const timeFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIMEZONE,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

export function formatIstTime(date: Date): string {
  return timeFormatter.format(date);
}

/** "6 AM", "12 PM", "5 PM" */
export function hourLabel(hour: number): string {
  const h = hour % 12 === 0 ? 12 : hour % 12;
  return `${h} ${hour < 12 ? "AM" : "PM"}`;
}
