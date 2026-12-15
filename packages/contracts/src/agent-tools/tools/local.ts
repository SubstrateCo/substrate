import {
  memoryReviewOperationSchema,
  memoryScopeSchema,
  memorySourceReferencesSchema,
  memoryText,
} from "../../agent-work/memory.ts";
import { z } from "zod";

/** Tools the agent's host handles itself. Their calls never reach the server. */
export const localTools = {
  search_memory: {
    title: "Search memory",
    description:
      "Retrieve stored memory left out of context. query matches every whitespace-separated term in entry text, in any order and without case sensitivity. Filter by scope, or pass an id to read one entry. With no filters, browse all live entries. Results are bounded to 4,000 reference tokens; continue with nextCursor and the same filters. An oversized entry is split: offset counts Unicode code points, and complete=false means its text continues on the next page. Private entries remain private: never quote them where other people can read.",
    readOnly: true,
    idempotent: true,
    input: z.strictObject({
      query: z.string().trim().min(1).max(500).optional(),
      scope: memoryScopeSchema.optional(),
      id: z.uuid().optional(),
      cursor: z
        .string()
        .max(200)
        .optional()
        .describe("Pass nextCursor unchanged with the same filters."),
    }),
    output: z.object({
      entries: z.array(
        z.object({
          id: z.uuid(),
          scope: memoryScopeSchema,
          text: z.string(),
          expiresAt: z.string().nullable(),
          originPrivate: z.boolean(),
          offset: z.number().int().min(0),
          complete: z.boolean(),
        }),
      ),
      nextCursor: z.string().nullable(),
    }),
  },
  remember: {
    title: "Remember",
    description:
      "Save one lasting owner rule and when it applies in profile, in any mode. For profile, sources must cite the supporting owner message or answer's item ID as {kind: 'input', id}. Use replaces for corrections, forget for withdrawals. If full, shorten entries or merge overlapping rules without losing any, then retry. Never use notes as overflow. Notes hold temporary state (14 days by default, 90 max). Unattended or isolated turns maintain notes only for their current routine/subscription or those named in delivered items. The host records this turn. For copies or merges, cite each source as {kind: 'memory', id}.",
    readOnly: false,
    idempotent: false,
    input: z.strictObject({
      scope: memoryScopeSchema,
      text: memoryText,
      expiresAt: z.iso.datetime({ offset: true }).optional(),
      replaces: z.uuid().optional(),
      sources: memorySourceReferencesSchema.optional(),
    }),
    output: z.object({ id: z.uuid() }),
  },
  forget: {
    title: "Forget",
    description:
      "Remove a withdrawn, obsolete or safely consolidated entry by ID. For a profile rule, sources must cite the supporting owner message or answer's item ID as {kind: 'input', id}. Never drop an active rule to make space or replace a withdrawn rule with a note that it ended.",
    readOnly: false,
    idempotent: true,
    input: z.strictObject({ id: z.uuid(), sources: memorySourceReferencesSchema.optional() }),
    output: z.object({ forgotten: z.literal(true) }),
  },
  update_memory: {
    title: "Update memory",
    description:
      "Apply a background review atomically. For each add or replace, cite sources from this review: {kind: 'memory', id} or {kind: 'turn', id}. Every profile change, including removal, must also cite its supporting owner message or answer's item ID as {kind: 'input', id}. Whole turns and existing memories do not authorize rule changes. The host preserves provenance and privacy. Keep owner rules in profile, temporary state in notes, scoped learning in its routine or subscription, and record facts on the record. On replace, set expiresAt to renew an expiry; omit it to keep the current expiry. If full, shorten entries or merge overlapping rules without losing any. Never use notes as overflow. Send {operations: []} for no changes. If memory changed since this review began, end the review without further writes so a fresh review can run.",
    readOnly: false,
    idempotent: false,
    input: z.strictObject({ operations: z.array(memoryReviewOperationSchema) }),
    output: z.object({ applied: z.number().int().min(0) }),
  },
  save_handoff: {
    title: "Save handoff",
    description:
      "Save goals, open work and IDs to reopen. Keep selection rules, not sensitive values. Recheck access next session.",
    readOnly: false,
    idempotent: true,
    input: z
      .object({
        objectives: z.string().trim().min(1).max(4000),
        openWork: z.string().max(8000),
        references: z
          .array(z.string().trim().min(1).max(500))
          .max(50)
          .describe("Record IDs, links or file paths to reopen."),
      })
      .strict(),
    output: z.object({ saved: z.literal(true) }),
  },
} as const;
