import {
  interfaceCoordinate,
  interfaceLength,
  interfaceProps,
  MAX_INTERFACE_DEPTH,
  type InterfaceNode,
} from "@substrate/contracts/interfaces";

import type { TagTone } from "@/components/feedback/badges/tag";
import { z } from "zod";

type PropValue = InterfaceNode["props"][string] | undefined;

const coordinate = interfaceCoordinate.optional();
const length = interfaceLength.optional();
const text = z.string().optional();
const scalar = z.union([z.string(), z.number()]).optional();
const iconSize = z.number().catch(16);

export const CHART_SERIES_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
] as const;

export function resolveColor(value: PropValue): string | undefined {
  const color = interfaceProps.shape.color.safeParse(value).data;
  if (!color || color.startsWith("#")) return color;
  if (color === "none" || color === "currentColor") return color;
  return `var(--${color})`;
}

export function stringProp(node: InterfaceNode, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = text.safeParse(node.props[key]).data;
    if (value !== undefined) return value;
  }
}

export function nodeTitle(node: InterfaceNode) {
  return stringProp(node, "title", "label");
}

export function numberProp(node: InterfaceNode, key: string): number | undefined {
  return coordinate.safeParse(node.props[key]).data;
}

export function lengthProp(node: InterfaceNode, key: string): number | undefined {
  return length.safeParse(node.props[key]).data;
}

export function opacityProp(node: InterfaceNode): number | undefined {
  return interfaceProps.shape.opacity.safeParse(node.props.opacity).data;
}

export function scalarStringProp(node: InterfaceNode, key: string): string | undefined {
  return scalar.safeParse(node.props[key]).data?.toString();
}

export function displayValue(node: InterfaceNode): string {
  return (
    stringProp(node, "text") ??
    scalarStringProp(node, "value") ??
    stringProp(node, "label", "title") ??
    ""
  );
}

export function safeIconSize(node: InterfaceNode): number {
  const size = iconSize.parse(node.props.size);
  return Math.min(128, Math.max(8, Math.round(size)));
}

export function buildTransform(node: InterfaceNode): string | undefined {
  const translateX = numberProp(node, "translateX");
  const translateY = numberProp(node, "translateY");
  const rotate = numberProp(node, "rotate");
  const parts: string[] = [];
  if (translateX !== undefined || translateY !== undefined) {
    parts.push(`translate(${translateX ?? 0} ${translateY ?? 0})`);
  }
  if (rotate !== undefined) {
    parts.push(`rotate(${rotate})`);
  }
  return parts.length > 0 ? parts.join(" ") : undefined;
}

export function gapClass(node: InterfaceNode, fallback: string): string {
  const gap = lengthProp(node, "gap");
  if (gap === undefined) return fallback;
  if (gap === 0) return "gap-0";
  if (gap <= 4) return "gap-1";
  if (gap <= 8) return "gap-2";
  if (gap <= 12) return "gap-3";
  if (gap <= 16) return "gap-4";
  if (gap <= 20) return "gap-5";
  if (gap <= 24) return "gap-6";
  if (gap <= 32) return "gap-8";
  if (gap <= 40) return "gap-10";
  if (gap <= 48) return "gap-12";
  return "gap-16";
}

const GRID_COLUMNS = [
  "grid-cols-1",
  "grid-cols-1 @sm:grid-cols-2",
  "grid-cols-1 @sm:grid-cols-2 @lg:grid-cols-3",
  "grid-cols-1 @sm:grid-cols-2 @lg:grid-cols-4",
  "grid-cols-1 @sm:grid-cols-2 @lg:grid-cols-5",
  "grid-cols-1 @sm:grid-cols-3 @lg:grid-cols-6",
  "grid-cols-1 @sm:grid-cols-3 @lg:grid-cols-7",
  "grid-cols-1 @sm:grid-cols-4 @lg:grid-cols-8",
  "grid-cols-1 @sm:grid-cols-3 @lg:grid-cols-9",
  "grid-cols-1 @sm:grid-cols-5 @lg:grid-cols-10",
  "grid-cols-1 @sm:grid-cols-4 @lg:grid-cols-11",
  "grid-cols-1 @sm:grid-cols-4 @lg:grid-cols-12",
] as const;

export function gridColumnsClass(node: InterfaceNode): string {
  const columns = Math.round(numberProp(node, "columns") ?? 2);
  return GRID_COLUMNS[Math.min(GRID_COLUMNS.length, Math.max(1, columns)) - 1]!;
}

export function badgeTone(node: InterfaceNode): TagTone {
  const token = stringProp(node, "color", "fill", "stroke");
  if (token === "success" || token === "warning" || token === "destructive") return token;
  return "default";
}

export function nodeSelectionId(node: InterfaceNode, fallbackId: string): string {
  return node.id ?? stringProp(node, "label") ?? fallbackId;
}

export function localFilter(node: InterfaceNode, path: string, filters: Record<string, string>) {
  const title = nodeTitle(node);
  const table = node.type === "DataTable";
  const name = title ?? (table ? "Table" : "list");
  const filterKey =
    node.props.searchable === true ? `${table ? "table" : "list"}:${node.id || path}` : null;
  const query = filterKey ? (filters[filterKey] ?? "").trim().toLowerCase() : "";
  return { title, name, filterKey, query };
}

export function extractSearchText(node: InterfaceNode, depth = 0): string {
  if (depth > MAX_INTERFACE_DEPTH) return "";
  const parts: string[] = [];
  for (const key of ["title", "label", "text", "detail", "value"]) {
    const value = scalarStringProp(node, key);
    if (value !== undefined) parts.push(value);
  }
  for (const child of node.children) {
    const nested = extractSearchText(child, depth + 1);
    if (nested) parts.push(nested);
  }
  return parts.join(" ");
}

export function childKey(node: InterfaceNode, path: string, index: number): string {
  return node.id ? `${path}/${node.id}-${index}` : `${path}/${node.type}-${index}`;
}
