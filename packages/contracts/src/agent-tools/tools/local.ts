import {
  memoryReviewOperationSchema,
  memoryLimits,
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
    description: `Save a transferable owner preference in profile, a verified method or pending work in notes (14 days by default, 90 max), or job learning in its subscription/routine. Each entry allows at most ${memoryLimits.shortEntryChars} characters in profile/notes or ${memoryLimits.scopedEntryChars} in routine/subscription. Shorten an oversized entry and retry. Read current task and watch state live; never store it in profile. Profile requires the supporting owner item's {kind: 'input', id}; only profile entries can be additional memory sources. Use replaces for corrections, forget for withdrawals. If full, shorten or merge without losing rules, then retry. Never use notes as overflow. Unattended or isolated turns maintain notes only for their current routine/subscription or those named in delivered items. For copies or merges cite each {kind: 'memory', id}.`,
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
      "Commit one background review atomically. For each add or replace, cite sources from this review: {kind: 'memory', id} or {kind: 'turn', id}. Profile changes and removals require the supporting owner input's item ID as {kind: 'input', id}. The sole exception is consolidate: name 2–20 equivalent profile IDs and copy one rule verbatim, preserving every condition and exception. It inherits all sources and privacy; it cannot introduce or withdraw a rule. Leave uncertain rules separate. The host preserves provenance and privacy. Keep temporary state in notes, job learning in its routine/subscription and record facts on the record. On replace, omit expiresAt to keep its expiry. Never use notes as profile overflow. Send {operations: []} for no changes. A successful call durably records completion; finish without further writes. If memory changed since this review began, end without writes so a fresh review can run.",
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
