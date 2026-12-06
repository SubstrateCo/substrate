import {
  memoryLimits,
  memoryReviewOperationSchema,
  memoryScopeSchema,
  memorySourceReferencesSchema,
} from "../../agent-work/memory.ts";
import { z } from "zod";

/** Tools the agent's host handles itself. Their calls never reach the server. */
export const localTools = {
  remember: {
    title: "Remember",
    description:
      "Keep what you learned, so that later conversations have it. profile: a lasting rule for how your owner wants things done, such as a preference, a default or a procedure; one rule per entry, with when it applies. notes: working state with an expiry, 14 days by default and at most 90. A subscription or routine scope: what you learned there. When your owner changes a rule, pass the old entry's ID in replaces; do not add a second entry. When your owner takes a rule back, call forget; do not replace it with an entry that says it ended. The host records this turn as the source: set sources only when you copy or merge entries, as {kind: 'memory', id}. If full, merge or replace entries first. Only the owner can ask you to remember or forget.",
    readOnly: false,
    idempotent: false,
    input: z.strictObject({
      scope: memoryScopeSchema,
      text: z.string().trim().min(1).max(memoryLimits.scopedEntryChars),
      expiresAt: z.iso.datetime({ offset: true }).optional(),
      replaces: z.uuid().optional(),
      sources: memorySourceReferencesSchema.optional(),
    }),
    output: z.object({ id: z.uuid() }),
  },
  forget: {
    title: "Forget",
    description:
      "Remove one memory entry by ID: your owner took the rule back, or it no longer holds. Removing it is enough; do not add an entry that says it ended. Only the owner can ask you to forget.",
    readOnly: false,
    idempotent: true,
    input: z.strictObject({ id: z.uuid() }),
    output: z.object({ forgotten: z.literal(true) }),
  },
  update_memory: {
    title: "Update memory",
    description:
      "Apply your background review to memory in one transaction. Every add or replace must name at least one source shown in this review: {kind: 'memory', id} for a memory entry or {kind: 'turn', id} for a transcript turn. The host validates sources, preserves their provenance, and keeps writes private when the review includes private context. Keep owner preferences in profile, expiring work state in notes, and scoped learning in its subscription or routine. Facts about a record belong in that record. If full, merge or replace entries first. An empty operations list records that no changes are needed.",
    readOnly: false,
    idempotent: false,
    input: z.strictObject({ operations: z.array(memoryReviewOperationSchema) }),
    output: z.object({ applied: z.number().int().min(0) }),
  },
  save_handoff: {
    title: "Save handoff",
    description:
      "Save what the next session needs to continue this conversation: the objectives, the open work, and references to reopen. Call it once when asked to hand off.",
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
