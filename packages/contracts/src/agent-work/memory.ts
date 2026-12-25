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

export function memoryEntryLengthError(scope: MemoryScope, length: number) {
  const maximum =
    scope.kind === "profile" || scope.kind === "notes"
      ? memoryLimits.shortEntryChars
      : memoryLimits.scopedEntryChars;
  return length > maximum
    ? `${scope.kind} memory entry exceeds ${maximum} characters. Shorten this entry and retry.`
    : undefined;
}

/** Free note slots or characters per scope. Negative values are the proposed shortfall. */
export function memorySpace(
  entries: readonly (Pick<MemoryEntry, "scope" | "text"> | { scopeKey: string; text: string })[],
) {
  const free = new Map<string, number>([
    ["notes", memoryLimits.notesEntries],
    ["profile", memoryLimits.profileChars],
  ]);
  for (const entry of entries) {
    const key = "scopeKey" in entry ? entry.scopeKey : memoryScopeKey(entry.scope);
    free.set(
      key,
      (free.get(key) ?? memoryLimits.scopedChars) - (key === "notes" ? 1 : entry.text.length),
    );
  }
  return free;
}

export class MemoryCapacityError extends Error {
  constructor(readonly shortages: { key: string; amount: number }[]) {
    const details = shortages.map(({ key, amount }) => {
      const unit = key === "notes" ? "note slot" : `${key.split(":")[0]} character`;
      const scope = key.includes(":") ? ` [${key}]` : "";
      return `${amount} more ${unit}${amount === 1 ? "" : "s"}${scope}`;
    });
    super(`Memory is full. This update needs ${details.join(", ")}.`);
  }
}

/** The turn error carries scope references, never the contents of the local memory. */
export function memoryCapacityDetails(error: string) {
  const scopes: Extract<MemoryScope, { id: string }>[] = [];
  const message = error.replace(
    /\[(routine|subscription):([\da-f-]{36})\]/gi,
    (token, kind, id) => {
      const scope = memoryScopeSchema.safeParse({ kind, id });
      if (!scope.success || !("id" in scope.data)) return token;
      scopes.push(scope.data);
      return `(${scope.data.id.slice(0, 8)})`;
    },
  );
  return { message, scopes };
}

export const memoryText = z.string().trim().min(1).max(memoryLimits.scopedEntryChars);
export const memorySourceReferencesSchema = z
  .array(z.strictObject({ kind: z.enum(["memory", "turn", "input"]), id: z.uuid() }))
  .min(1)
  .max(50);
export type MemorySourceReference = z.infer<typeof memorySourceReferencesSchema>[number];

/** Resolved by the host, never supplied by the model. */
export interface MemorySource {
  inputId?: string;
  memoryId: string | null;
  turnId: string | null;
  conversationId: string | null;
  threadId: string | null;
  private: boolean;
}

const addMemoryOperation = z.strictObject({
  op: z.literal("add"),
  scope: memoryScopeSchema,
  text: memoryText,
  expiresAt: z.iso.datetime({ offset: true }).optional(),
  sources: memorySourceReferencesSchema.optional(),
  private: z
    .boolean()
    .optional()
    .describe(
      "Optionally mark an entry private. The host also preserves source privacy; false cannot make private material public.",
    ),
});
const replaceMemoryOperation = z.strictObject({
  op: z.literal("replace"),
  id: z.uuid(),
  text: memoryText,
  expiresAt: z.iso
    .datetime({ offset: true })
    .optional()
    .describe("Omit to keep the current expiry."),
  sources: memorySourceReferencesSchema.optional(),
});
const removeMemoryOperation = z.strictObject({
  op: z.literal("remove"),
  id: z.uuid(),
  sources: memorySourceReferencesSchema.optional(),
});
const consolidateMemoryOperation = z.strictObject({
  op: z.literal("consolidate"),
  ids: z
    .array(z.uuid())
    .min(2)
    .max(20)
    .refine((ids) => new Set(ids).size === ids.length),
  text: memoryText.describe(
    "Copy one existing rule verbatim. Merge only equivalent rules with identical conditions and exceptions. Leave uncertain rules separate. Sources and privacy are inherited by the host.",
  ),
});

export const memoryOperationSchema = z.discriminatedUnion("op", [
  addMemoryOperation,
  replaceMemoryOperation,
  removeMemoryOperation,
  consolidateMemoryOperation,
]);
export type MemoryOperation = z.infer<typeof memoryOperationSchema>;

export const memoryReviewOperationSchema = z.discriminatedUnion("op", [
  addMemoryOperation.extend({ sources: memorySourceReferencesSchema }),
  replaceMemoryOperation.extend({ sources: memorySourceReferencesSchema }),
  removeMemoryOperation,
  consolidateMemoryOperation,
]);

export interface MemoryEntry {
  id: string;
  scope: MemoryScope;
  text: string;
  expiresAt: string | null;
  originTurnId: string | null;
  originConversationId: string | null;
  originThreadId: string | null;
  originPrivate: boolean;
  sources: MemorySource[];
  createdAt: number;
  updatedAt: number;
}
