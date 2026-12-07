import type { HarnessPlan } from "@substrate/contracts/harness-runtime";

import { runtimeLimits } from "../limits.ts";
import type { AcpUpdate } from "./driver.ts";
import type { PlanUpdate } from "@agentclientprotocol/sdk/experimental/v2/unstable";
import { z } from "zod";

export const { progressMaxCharacters } = runtimeLimits.acp;

/** The severity is an open enum (NoticeSeverity, dist/v1/unstable/schema/types.gen.d.ts:3864). */
export function noticeUpdate(notice: {
  severity: string;
  title: string;
  description?: string | null;
}): AcpUpdate {
  const severity =
    notice.severity === "warning" || notice.severity === "error" ? notice.severity : "info";
  const message = notice.description ? `${notice.title}: ${notice.description}` : notice.title;
  return { type: "notice", severity, message };
}

/** Keep progress compact. Full tool output stays inside the ACP adapter. */
export function progressSummary(value: string) {
  const paragraph = value.trim().split(/\r?\n\s*\r?\n/)[0] ?? "";
  const text = paragraph.replace(/\s+/g, " ");
  return text.length > progressMaxCharacters
    ? `${text.slice(0, progressMaxCharacters - 1)}…`
    : text;
}

const contentItem = z.object({
  type: z.literal("content"),
  content: z.object({ type: z.literal("text"), text: z.string() }),
});

export function toolText(content: unknown[] | null | undefined): string {
  let text = "";
  for (const item of content ?? []) {
    const parsed = contentItem.safeParse(item);
    if (parsed.success) text += parsed.data.content.text;
    else if (text) break;
  }
  return text;
}

export function toolSummary(content: unknown[] | null | undefined): string | null | undefined {
  if (content === undefined) return undefined;
  return progressSummary(toolText(content)) || null;
}

const plan = z.object({
  type: z.literal("items"),
  planId: z.string(),
  entries: z.array(
    z.object({
      content: z.string(),
      status: z.enum(["pending", "in_progress", "completed"]),
    }),
  ),
});

const markdownPlan = z.object({
  type: z.literal("markdown"),
  planId: z.string(),
  content: z.string(),
});

export function progressPlan(value: PlanUpdate["plan"]): HarnessPlan | undefined {
  const parsed = plan.safeParse(value);
  if (!parsed.success) {
    const markdown = markdownPlan.safeParse(value);
    if (!markdown.success) return undefined;
    return { id: markdown.data.planId, summary: progressSummary(markdown.data.content), steps: [] };
  }
  return {
    id: parsed.data.planId,
    steps: parsed.data.entries.map((entry) => ({
      text: progressSummary(entry.content),
      status: entry.status,
    })),
  };
}
