import { memoryLimits, memoryOperationSchema, memoryScopeSchema } from "../../agent-work/memory.ts";
import { z } from "zod";

/** Tools the agent's host handles itself. Their calls never reach the server. */
export const localTools = {
  remember: {
    title: "Remember",
    description:
      "Keep a lasting owner preference in profile, working state in notes, or learning in its subscription or routine scope. Notes expire after 14 days by default, at most 90 days. Use replaces to replace an entry in the same scope. If full, merge or replace entries first. Only the owner can ask you to remember or forget.",
    readOnly: false,
    idempotent: false,
    input: z.strictObject({
      scope: memoryScopeSchema,
      text: z.string().trim().min(1).max(memoryLimits.scopedEntryChars),
      expiresAt: z.iso.datetime({ offset: true }).optional(),
      replaces: z.uuid().optional(),
    }),
    output: z.object({ id: z.uuid() }),
  },
  forget: {
    title: "Forget",
    description: "Remove one memory entry by ID. Only the owner can ask you to forget.",
    readOnly: false,
    idempotent: true,
    input: z.strictObject({ id: z.uuid() }),
    output: z.object({ forgotten: z.literal(true) }),
  },
  update_memory: {
    title: "Update memory",
    description:
      "Apply your background review to memory in one transaction. Add, replace or remove entries by ID. Keep owner preferences in profile, expiring work state in notes, and scoped learning in its subscription or routine. Facts about a record belong in that record. An entry learned in a direct conversation or copied or merged from a private entry stays private: set private to true on adds. Replacements keep their private flag. If full, merge or replace entries first.",
    readOnly: false,
    idempotent: false,
    input: z.strictObject({ operations: z.array(memoryOperationSchema) }),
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
