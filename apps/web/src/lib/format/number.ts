const formats = new Map<string, Intl.NumberFormat>();

/**
 * A shared formatter for a locale and options. Building an `Intl.NumberFormat` costs far more
 * than formatting with one, and lists format one value per row on every render.
 */
export function numberFormat(locale: string | undefined, options: Intl.NumberFormatOptions = {}) {
  const key = `${locale ?? ""} ${JSON.stringify(options)}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, options);
    formats.set(key, format);
  }
  return format;
}

export const badgeCount = (count: number) => (count > 99 ? "99+" : String(count));
