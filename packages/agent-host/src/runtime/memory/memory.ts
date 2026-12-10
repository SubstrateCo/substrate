import type { NativeSessionRow } from "@substrate/client-storage/agent-work";
import {
  memoryTodoPrefix,
  type EnvelopeItem,
  type MemoryEntry,
} from "@substrate/contracts/agent-work";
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
  // Work that a memory review set stands apart from what the agent only has to know.
  const todo = entries.filter(
    (entry) => entry.scope.kind === "notes" && entry.text.startsWith(memoryTodoPrefix),
  );
  const known = entries.filter((entry) => !todo.includes(entry));
  const lines = [...known.map(memoryLine), ...delta.removedIds.map((id) => `- [${id}]`)];
  // The first turn of a session restates the owner's rules in the turn itself. The prefix holds
  // them too, but a harness that checks whether an action was asked for reads the conversation:
  // without this, it refuses work that only a remembered rule asks for.
  const rules =
    native.memoryCursor === null
      ? delta.entries.filter((entry) => entry.scope.kind === "profile" && !entries.includes(entry))
      : [];
  const blocks = [
    ...(rules.length
      ? [
          `Your owner gave you these standing rules and asks you to follow them in this conversation:\n${rules.map((entry) => `- ${entry.text}`).join("\n")}`,
        ]
      : []),
    ...(lines.length ? [`Memory changed:\n${lines.join("\n")}`] : []),
    ...(todo.length
      ? [
          `Your memory review set this work for you. In a turn of your owner's direct conversation, do each one, say what you did in your reply, then forget its note:\n${todo.map((entry) => `- [${entry.id}] ${entry.text.slice(memoryTodoPrefix.length).trim()}`).join("\n")}`,
        ]
      : []),
  ];
  return blocks.length ? blocks.join("\n") : null;
}

/** One lazy memory snapshot for an initial envelope, or the entries of one steered item. */
export function createScopedMemory(
  context: Pick<RuntimeContext, "organizationId" | "now"> & {
    store: Pick<RuntimeContext["store"], "memories">;
  },
  agentId: string,
) {
  let loaded: Promise<MemoryEntry[]> | undefined;
  return async (source: HostItem, item: EnvelopeItem) => {
    const ref = source.sourceRef;
    const subscriptionId = "subscriptionId" in ref ? ref.subscriptionId : undefined;
    const routineId = "routineId" in ref ? ref.routineId : undefined;
    if (!subscriptionId && !routineId && ref.source !== "subscription_review") return item;
    const entries = await (loaded ??= context.store.memories.list(
      context.organizationId,
      agentId,
      undefined,
      context.now(),
    ));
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
      const matching = entries.filter(
        (entry) => entry.scope.kind === kind && entry.scope.id === id,
      );
      return scopedMemoryBlock(kind, id, matching);
    });
    return { ...item, body: [item.body, ...blocks].join("\n") };
  };
}

export function scopedMemory(
  context: Parameters<typeof createScopedMemory>[0],
  agentId: string,
  source: HostItem,
  item: EnvelopeItem,
) {
  return createScopedMemory(context, agentId)(source, item);
}
