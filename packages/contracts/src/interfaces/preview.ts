import { interfaceNode } from "./nodes.ts";
import { z } from "zod";

export const previewReport = z.object({
  total: z.number().int().nonnegative(),
  counts: z.record(z.string(), z.number()),
  issues: z.array(z.string().max(500)).max(8),
  width: z.number().optional(),
  height: z.number().optional(),
  contentHeight: z.number().optional(),
});
/** Only the desktop proxy sees the tree. Only the harness receives the encoded image. */
export const previewTransport = previewReport.extend({ root: interfaceNode.optional() });
export const previewResult = previewReport.extend({ jpeg: z.string().max(2_000_000).optional() });
export const previewOptions = z.object({
  viewport: z.enum(["desktop", "mobile"]),
  theme: z.enum(["light", "dark"]),
  root: interfaceNode,
});
/** Authenticated native capture callback; never includes application credentials. */
export const previewFrame = z.strictObject({
  jpeg: z.string().min(1).max(2_000_000),
  width: z.number().int().positive().max(4096),
  height: z.number().int().positive().max(4096),
  contentHeight: z.number().nonnegative(),
  issues: z.array(z.string().max(500)).max(8),
});
export type PreviewOptions = z.output<typeof previewOptions>;
export type PreviewCapture = (options: PreviewOptions) => Promise<{
  jpeg: string;
  width: number;
  height: number;
  contentHeight: number;
  issues: string[];
}>;
