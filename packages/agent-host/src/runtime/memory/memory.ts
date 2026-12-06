import type { NativeSessionRow } from "@substrate/client-storage/agent-work";
import type { EnvelopeItem, MemoryEntry } from "@substrate/contracts/agent-work";
import type { HostItem } from "@substrate/contracts/agent-work/control";

import { memoryLine, scopedMemoryBlock } from "../../turns/envelope.ts";
import type { RuntimeContext } from "../context.ts";

export async function memoryChanges(
  context: Pick<RuntimeContext, "organizationId" | "now"> & {
    store: Pick<RuntimeContext["store"], "memories">;
  },
  native: Pick<NativeSessionRow, "userAgentId" | "memoryCursor" | "prefix">,
  /** The live profile and notes entries, when the caller already read them. */
  profileAndNotes?: () => Promise<MemoryEntry[]>,
) {
  const org = context.organizationId;
  const now = context.now();
  const scopes = [{ kind: "profile" }, { kind: "notes" }] as const;
  const delta =
    native.memoryCursor === null
      ? {
          entries: await (profileAndNotes?.() ??
            context.store.memories.list(org, native.userAgentId, scopes, now)),
          removedIds: [],
        }
      : await context.store.memories.changedSince(
          org,
          native.userAgentId,
          ["profile", "notes"],
          native.memoryCursor,
          now,
        );
  const entries =
    native.memoryCursor === null && native.prefix?.includes("## What you remember")
      ? delta.entries.filter((entry) => entry.scope.kind !== "profile")
      : delta.entries;
  const lines = [...entries.map(memoryLine), ...delta.removedIds.map((id) => `- [${id}]`)];
  return lines.length ? `Memory changed:\n${lines.join("\n")}` : null;
}

export async function scopedMemory(
  context: RuntimeContext,
  agentId: string,
  source: HostItem,
  item: EnvelopeItem,
) {
  const ref = source.sourceRef;
  const subscriptionId = "subscriptionId" in ref ? ref.subscriptionId : undefined;
  const routineId = "routineId" in ref ? ref.routineId : undefined;
  if (!subscriptionId && !routineId && ref.source !== "subscription_review") return item;
  const entries = await context.store.memories.list(
    context.organizationId,
    agentId,
    undefined,
    context.now(),
  );
  const keys =
    ref.source === "subscription_review"
      ? [
          ...new Set(
            entries.flatMap((entry) =>
              entry.scope.kind === "subscription" ? [entry.scope.id] : [],
            ),
          ),
        ]
      : [subscriptionId ?? routineId!];
  const kind = routineId ? "routine" : "subscription";
  const blocks = keys.map((id) => {
    const matching = entries.filter((entry) => entry.scope.kind === kind && entry.scope.id === id);
    return scopedMemoryBlock(kind, id, matching);
  });
  return { ...item, body: [item.body, ...blocks].join("\n") };
}
