// Normalize the two obsolete HTTP date formats before checking the UTC round trip.
function httpDate(value: string, now: number): string {
  const rfc850 =
    /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d{2})-([a-z]{3})-(\d{2}) (\d{2}:\d{2}:\d{2}) GMT$/i.exec(
      value,
    );
  if (rfc850) {
    const [, weekday, day, month, year, time] = rfc850;
    // RFC 9110: interpret a year more than 50 years ahead as the previous century.
    const cutoff = new Date(now).getUTCFullYear() + 50;
    const fullYear = Math.floor((cutoff - Number(year)) / 100) * 100 + Number(year);
    return `${weekday!.slice(0, 3)}, ${day} ${month} ${fullYear} ${time} GMT`;
  }
  const asctime = /^([a-z]{3}) ([a-z]{3}) ([ \d]\d) (\d{2}:\d{2}:\d{2}) (\d{4})$/i.exec(value);
  if (asctime) {
    const [, weekday, month, day, time, year] = asctime;
    return `${weekday}, ${day!.replace(" ", "0")} ${month} ${year} ${time} GMT`;
  }
  return value;
}

/** Parses an HTTP `Retry-After` header (non-negative seconds or HTTP date) into milliseconds from `now`. */
export function parseRetryAfterMs(header: string | null, now = Date.now()): number | null {
  if (header === null) return null;
  const value = header.trim();
  if (/^\d+$/.test(value)) {
    const delay = Number(value) * 1000;
    return Number.isFinite(delay) ? delay : null;
  }
  const date = httpDate(value, now);
  const timestamp = Date.parse(date);
  if (!Number.isFinite(timestamp)) return null;
  if (new Date(timestamp).toUTCString().toLowerCase() !== date.toLowerCase()) return null;
  return Math.max(0, timestamp - now);
}
