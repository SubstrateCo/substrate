import type { InterfaceNode } from "@substrate/contracts/interfaces";

import type { TagTone } from "@/components/feedback/badges/tag";
import { z } from "zod";

export const MAX_RENDER_DEPTH = 24;
const DEFAULT_VIEWBOX = "0 0 520 300";

const MAX_PATH_LENGTH = 8192;
const HEX_COLOR_RE = /^#(?:[\da-fA-F]{3}|[\da-fA-F]{6})$/;
const VIEWBOX_RE = /^-?\d+ -?\d+ [1-9]\d* [1-9]\d*$/;
const PATH_DATA_RE = /^[Mm][MmZzLlHhVvCcSsQqTtAaEe\d., +-]*$/;
const POINTS_RE = /^[\d., +-]+$/;

type PropValue = InterfaceNode["props"][string] | undefined;

const stringSchema = z.string();
const coordSchema = z.number().min(-100_000).max(100_000);
const lengthSchema = z.number().min(0).max(100_000);
const opacitySchema = z.number().min(0).max(1);
const finiteNumberSchema = z.number();
const scalarSchema = z.union([z.string(), z.number()]);
const textAnchorSchema = z.enum(["start", "middle", "end"]);

export const CHART_SERIES_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
] as const;

const THEME_COLORS = new Map<string, string>([
  ["none", "none"],
  ["currentColor", "currentColor"],
  ["primary", "var(--primary)"],
  ["muted", "var(--muted)"],
  ["accent", "var(--accent)"],
  ["success", "var(--success)"],
  ["warning", "var(--warning)"],
  ["destructive", "var(--destructive)"],
  ["foreground", "var(--foreground)"],
  ["background", "var(--background)"],
  ...CHART_SERIES_COLORS.map((color, index) => [`chart-${index + 1}`, color] as const),
]);

export function resolveColor(value: PropValue): string | undefined {
  const color = stringSchema.safeParse(value).data;
  if (color === undefined) return undefined;
  return HEX_COLOR_RE.test(color) ? color : THEME_COLORS.get(color);
}

export function stringProp(node: InterfaceNode, key: string): string | undefined {
  return stringSchema.safeParse(node.props[key]).data;
}

export function nodeTitle(node: InterfaceNode) {
  return stringProp(node, "title") ?? stringProp(node, "label");
}

export function numberProp(node: InterfaceNode, key: string): number | undefined {
  return coordSchema.safeParse(node.props[key]).data;
}

export function lengthProp(node: InterfaceNode, key: string): number | undefined {
  return lengthSchema.safeParse(node.props[key]).data;
}

export function opacityProp(node: InterfaceNode): number | undefined {
  return opacitySchema.safeParse(node.props.opacity).data;
}

export function booleanProp(node: InterfaceNode, key: string): boolean {
  return node.props[key] === true;
}

export function scalarStringProp(node: InterfaceNode, key: string): string | undefined {
  const parsed = scalarSchema.safeParse(node.props[key]);
  return parsed.success ? String(parsed.data) : undefined;
}

export function displayValue(node: InterfaceNode): string {
  return (
    stringProp(node, "text") ??
    scalarStringProp(node, "value") ??
    stringProp(node, "label") ??
    stringProp(node, "title") ??
    ""
  );
}

export function safeIconSize(node: InterfaceNode): number {
  const parsed = finiteNumberSchema.safeParse(node.props.size);
  if (!parsed.success) return 16;
  return Math.min(128, Math.max(8, Math.round(parsed.data)));
}

export function safeViewBox(node: InterfaceNode): string {
  const value = stringProp(node, "viewBox");
  if (!value || value.length > 80) return DEFAULT_VIEWBOX;
  return VIEWBOX_RE.test(value) ? value : DEFAULT_VIEWBOX;
}

export function safePathData(node: InterfaceNode): string | undefined {
  const value = stringProp(node, "d");
  if (!value || value.length > MAX_PATH_LENGTH) return undefined;
  return PATH_DATA_RE.test(value) ? value : undefined;
}

export function safePoints(node: InterfaceNode): string | undefined {
  const value = stringProp(node, "points");
  if (!value || value.length > MAX_PATH_LENGTH) return undefined;
  return POINTS_RE.test(value) ? value : undefined;
}

export function safeTextAnchor(node: InterfaceNode): "start" | "middle" | "end" | undefined {
  return textAnchorSchema.safeParse(node.props.textAnchor).data;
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
  const raw = numberProp(node, "columns");
  if (raw === undefined) return GRID_COLUMNS[1];
  const clamped = Math.min(12, Math.max(1, Math.round(raw)));
  return GRID_COLUMNS[clamped - 1] ?? GRID_COLUMNS[0];
}

export function badgeTone(node: InterfaceNode): TagTone {
  const token = stringProp(node, "color") ?? stringProp(node, "fill") ?? stringProp(node, "stroke");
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
  const filterKey = booleanProp(node, "searchable")
    ? `${table ? "table" : "list"}:${node.id || path}`
    : null;
  const query = filterKey ? (filters[filterKey] ?? "").trim().toLowerCase() : "";
  return { title, name, filterKey, query };
}

export function extractSearchText(node: InterfaceNode, depth = 0): string {
  if (depth > MAX_RENDER_DEPTH) return "";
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
