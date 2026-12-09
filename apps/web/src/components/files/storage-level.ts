import type { StorageUsage } from "@substrate/contracts/files/input";

/** From this share of the quota the meter warns. */
export const STORAGE_WARNING_PERCENT = 90;

export type StorageLevel = "normal" | "warning" | "full";

export interface StorageMeter {
  /** The bar's fill, 0–100. Over the quota it stays full. */
  bar: number;
  /** The shown whole percent. It is above 100 when the organization is over its quota. */
  percent: number;
  level: StorageLevel;
}

/**
 * The meter for a usage. The shown percent is never 0 while something is stored, and never 100
 * until the quota is reached, so rounding cannot hide the first file or claim a full workspace.
 */
export function storageMeter({ usedBytes, quotaBytes }: StorageUsage): StorageMeter {
  const used = Math.max(0, usedBytes);
  if (quotaBytes <= 0) return used ? { bar: 100, percent: 100, level: "full" } : empty;
  const exact = (used / quotaBytes) * 100;
  let percent = Math.floor(exact);
  if (used === 0) percent = 0;
  else if (used < quotaBytes) percent = Math.min(99, Math.max(1, Math.round(exact)));
  let level: StorageLevel = "normal";
  if (used >= quotaBytes) level = "full";
  else if (exact >= STORAGE_WARNING_PERCENT) level = "warning";
  return { bar: Math.min(100, exact), percent, level };
}

const empty: StorageMeter = { bar: 0, percent: 0, level: "normal" };

const units = [
  ["GB", 1024 ** 3],
  ["MB", 1024 ** 2],
  ["KB", 1024],
] as const;

/** Bytes in the largest unit that fits, with at most one decimal: "3.2 GB", "30 GB". */
export function storageAmount(bytes: number) {
  const [unit, size] = units.find(([, size]) => bytes >= size) ?? ["B", 1];
  return `${Number((bytes / size).toFixed(1))} ${unit}`;
}
