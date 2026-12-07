import { formatDateTime, formatShortDate, parseDateOnly } from "@substrate/contracts/format/date";
import type { JsonValue } from "@substrate/contracts/harness-runtime";
import type { dataColumnFormats } from "@substrate/contracts/interfaces/catalog";

import { numberFormat } from "@/components/table/columns/number-format";
import { z } from "zod";

type Format = (typeof dataColumnFormats)[number];

const number = z.number();
const text = z.string();
const flag = z.boolean();
const list = z.array(z.json());

function formatNumber(
  value: number,
  format: Format,
  options: { currency?: string; decimals?: number },
) {
  const digits =
    options.decimals === undefined
      ? {}
      : { minimumFractionDigits: options.decimals, maximumFractionDigits: options.decimals };
  if (format === "currency" && options.currency)
    return numberFormat(undefined, {
      style: "currency",
      currency: options.currency,
      ...digits,
    }).format(value);
  if (format === "percent")
    return numberFormat(undefined, { style: "percent", ...digits }).format(value);
  return numberFormat(undefined, digits).format(value);
}

function formatText(value: string, format: Format) {
  if (format === "date") {
    const date = parseDateOnly(value);
    return date ? formatShortDate(date) : value;
  }
  if (format === "datetime") return formatDateTime(value) || value;
  return value;
}

/** Shows a value the way its format names. A value that does not fit the format shows as text. */
export function formatValue(
  value: JsonValue | undefined,
  format: Format = "text",
  options: { currency?: string; decimals?: number } = {},
): string {
  if (value === null || value === undefined || value === "") return "";
  const asNumber = number.safeParse(value);
  if (asNumber.success)
    return format === "text" ? String(asNumber.data) : formatNumber(asNumber.data, format, options);
  const asText = text.safeParse(value);
  if (asText.success) return formatText(asText.data, format);
  const asFlag = flag.safeParse(value);
  if (asFlag.success) return asFlag.data ? "Yes" : "No";
  const asList = list.safeParse(value);
  if (asList.success) return asList.data.map((item) => formatValue(item)).join(", ");
  return JSON.stringify(value);
}
