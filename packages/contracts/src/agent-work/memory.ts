import { z } from "zod";

export const memoryLimits = {
  profileChars: 4000,
  scopedChars: 4000,
  notesEntries: 50,
  shortEntryChars: 500,
  scopedEntryChars: 2000,
  notesDefaultExpiryMs: 14 * 24 * 60 * 60_000,
  notesMaxExpiryMs: 90 * 24 * 60 * 60_000,
  tombstoneRetentionMs: 30 * 24 * 60 * 60_000,
} as const;

export const memoryScopeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("profile") }),
  z.strictObject({ kind: z.literal("notes") }),
  z.strictObject({ kind: z.literal("subscription"), id: z.uuid() }),
  z.strictObject({ kind: z.literal("routine"), id: z.uuid() }),
]);
export type MemoryScope = z.infer<typeof memoryScopeSchema>;

export function memoryScopeKey(scope: MemoryScope): string {
  return "id" in scope ? `${scope.kind}:${scope.id}` : scope.kind;
}

const text = z.string().trim().min(1).max(memoryLimits.scopedEntryChars);
export const memoryOperationSchema = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("add"),
    scope: memoryScopeSchema,
    text,
    expiresAt: z.iso.datetime({ offset: true }).optional(),
    private: z
      .boolean()
      .optional()
      .describe(
        "Set true for an entry learned in a direct conversation or copied or merged from a private entry. It stays private.",
      ),
  }),
  z.strictObject({ op: z.literal("replace"), id: z.uuid(), text }),
  z.strictObject({ op: z.literal("remove"), id: z.uuid() }),
]);
export type MemoryOperation = z.infer<typeof memoryOperationSchema>;

export interface MemoryEntry {
  id: string;
  scope: MemoryScope;
  text: string;
  expiresAt: string | null;
  originTurnId: string | null;
  originConversationId: string | null;
  originThreadId: string | null;
  originPrivate: boolean;
  createdAt: number;
  updatedAt: number;
}
