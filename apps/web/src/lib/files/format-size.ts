const KIB = 1024;
const MIB = KIB ** 2;
const GIB = KIB ** 3;

const STORAGE_UNITS = [
  ["GB", GIB],
  ["MB", MIB],
  ["KB", KIB],
] as const;

/** Binary file size for file lists and attachments ("42 B", "3 KiB", "1.5 MiB", or "—"). */
export function formatFileSize(size: number | null): string {
  if (size === null) return "—";
  if (size < KIB) return `${size} B`;
  if (size < MIB) return `${Math.ceil(size / KIB)} KiB`;
  return `${(size / MIB).toFixed(1)} MiB`;
}

/** Bytes in the largest unit that fits, with at most one decimal: "3.2 GB", "30 GB". */
export function formatStorageAmount(bytes: number): string {
  const [unit, size] = STORAGE_UNITS.find(([, size]) => bytes >= size) ?? ["B", 1];
  return `${Number((bytes / size).toFixed(1))} ${unit}`;
}

/** Storage size with exact byte count for cache diagnostics: "2 KB (2,048 bytes)". */
export function formatStorageBytes(bytes: number): string {
  const exact = `${bytes.toLocaleString()} ${bytes === 1 ? "byte" : "bytes"}`;
  const match = STORAGE_UNITS.find(([, divisor]) => bytes >= divisor);
  if (!match) return exact;
  const [unit, divisor] = match;
  return `${(bytes / divisor).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${unit} (${exact})`;
}
