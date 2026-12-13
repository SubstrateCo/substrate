import type { NativeSessionRow } from "@substrate/client-storage/agent-work";
import {
  memoryTodoPrefix,
  type EnvelopeItem,
  type MemoryEntry,
} from "@substrate/contracts/agent-work";
import type { HostItem } from "@substrate/contracts/agent-work/control";

import { memoryLine, scopedMemoryBlock } from "../../turns/envelope.ts";
import type { RuntimeContext } from "../context.ts";
import { runtimeCall, runRuntime, type RuntimeTask, RuntimeWorkError } from "../work.ts";
import type { MemoryBudget } from "./budget.ts";
import { memoryRelevance } from "./relevance.ts";
import { Effect } from "effect";

export type MemoryContext = Pick<RuntimeContext, "organizationId" | "now"> & {
  store: Pick<RuntimeContext["store"], "memories">;
};

type MemorySession = Pick<NativeSessionRow, "userAgentId" | "memoryCursor" | "prefix">;

export function memoryChanges(
  context: MemoryContext,
  native: MemorySession,
  /** The live profile and notes entries, when the caller already read them. */
  profileAndNotes?: () => Promise<MemoryEntry[]>,
  budget?: MemoryBudget,
  query = "",
) {
  return runRuntime(
    prepareMemoryChanges(
      context,
      native,
      profileAndNotes && runtimeCall(profileAndNotes),
      budget,
      query,
    ),
  );
}

export const prepareMemoryChanges = Effect.fnUntraced(function* (
  context: MemoryContext,
  native: MemorySession,
  profileAndNotes?: RuntimeTask<MemoryEntry[]>,
  budget?: MemoryBudget,
  query = "",
) {
  const org = context.organizationId;
  const now = context.now();
  const scopes = [{ kind: "profile" }, { kind: "notes" }] as const;
  const cursor = native.memoryCursor;
  const delta =
    cursor === null
      ? {
          entries: yield* (
            profileAndNotes ??
            runtimeCall(() => context.store.memories.list(org, native.userAgentId, scopes, now))
          ),
          removedIds: [],
        }
      : yield* runtimeCall(() =>
          context.store.memories.changedSince(
            org,
            native.userAgentId,
            ["profile", "notes"],
            cursor,
            now,
          ),
        );
  const recalled = new Set<string>();
  if (cursor !== null && query.trim()) {
    const available = yield* (
      profileAndNotes ??
      runtimeCall(() => context.store.memories.list(org, native.userAgentId, scopes, now))
    );
    const relevance = memoryRelevance(available, query);
    const changed = new Set(delta.entries.map((entry) => entry.id));
    for (const entry of available) {
      const ordinaryNote = entry.scope.kind === "notes" && !entry.text.startsWith(memoryTodoPrefix);
      if (!ordinaryNote || changed.has(entry.id) || !relevance.get(entry.id)) continue;
      recalled.add(entry.id);
      delta.entries.push(entry);
    }
  }
  return yield* Effect.try({
    try: () => selectMemory(native, delta, budget, query, recalled),
    catch: (cause) => new RuntimeWorkError({ cause }),
  });
});

function selectMemory(
  native: MemorySession,
  delta: { entries: MemoryEntry[]; removedIds: string[] },
  budget?: MemoryBudget,
  query = "",
  recalled = new Set<string>(),
) {
  let entries =
    native.memoryCursor === null && native.prefix?.includes("## What you remember")
      ? delta.entries.filter((entry) => entry.scope.kind !== "profile")
      : delta.entries;
  const rules =
    native.memoryCursor === null
      ? delta.entries.filter((entry) => entry.scope.kind === "profile" && !entries.includes(entry))
      : [];
  if (budget) {
    const relevance = memoryRelevance(entries, query);
    const required = entries.filter((entry) => entry.scope.kind === "profile");
    const notes = entries
      .filter((entry) => entry.scope.kind === "notes")
      .sort(
        (a, b) =>
          Number(b.text.startsWith(memoryTodoPrefix)) -
            Number(a.text.startsWith(memoryTodoPrefix)) ||
          Number(recalled.has(a.id)) - Number(recalled.has(b.id)) ||
          (relevance.get(b.id) ?? 0) - (relevance.get(a.id) ?? 0) ||
          b.updatedAt - a.updatedAt ||
          a.id.localeCompare(b.id),
      );
    entries = required;
    if (!budget.fits(renderMemoryChanges(entries, rules, delta.removedIds, recalled) ?? ""))
      budget.require(renderMemoryChanges(entries, rules, delta.removedIds, recalled) ?? "");
    for (const note of notes) {
      const after =
        renderMemoryChanges([...entries, note], rules, delta.removedIds, recalled) ?? "";
      // Check the complete candidate, so headings and expiry/ID metadata count too.
      if (budget.fits(after)) entries.push(note);
      else budget.omit();
    }
    budget.require(renderMemoryChanges(entries, rules, delta.removedIds, recalled) ?? "");
  }
  return renderMemoryChanges(entries, rules, delta.removedIds, recalled);
}

function renderMemoryChanges(
  entries: MemoryEntry[],
  rules: MemoryEntry[],
  removedIds: string[],
  recalled: Set<string>,
) {
  // Work that a memory review set stands apart from what the agent only has to know.
  const todo = entries.filter(
    (entry) => entry.scope.kind === "notes" && entry.text.startsWith(memoryTodoPrefix),
  );
  const known = entries.filter((entry) => !todo.includes(entry));
  const relevant = known.filter((entry) => recalled.has(entry.id));
  const lines = [
    ...known.flatMap((entry) => (recalled.has(entry.id) ? [] : [memoryLine(entry)])),
    ...removedIds.map((id) => `- [${id}]`),
  ];
  // The first turn of a session restates the owner's rules in the turn itself. The prefix holds
  // them too, but a harness that checks whether an action was asked for reads the conversation:
  // without this, it refuses work that only a remembered rule asks for.
  const blocks = [
    ...(rules.length
      ? [
          `Your owner gave you these standing rules and asks you to follow them in this conversation:\n${rules.map((entry) => `- ${entry.text}`).join("\n")}`,
        ]
      : []),
    ...(lines.length ? [`Memory changed:\n${lines.join("\n")}`] : []),
    ...(relevant.length ? [`Relevant memory:\n${relevant.map(memoryLine).join("\n")}`] : []),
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
  context: MemoryContext,
  agentId: string,
  budget?: MemoryBudget,
  excludePrivate = false,
) {
  const enrich = Effect.runSync(scopedSnapshot(context, agentId, budget, excludePrivate));
  return (source: HostItem, item: EnvelopeItem) => runRuntime(enrich(source, item));
}

export const scopedSnapshot = Effect.fnUntraced(function* (
  context: MemoryContext,
  agentId: string,
  budget?: MemoryBudget,
  excludePrivate = false,
) {
  const loaded = yield* Effect.cached(
    runtimeCall(() =>
      context.store.memories.list(context.organizationId, agentId, undefined, context.now()),
    ).pipe(
      Effect.map((rows) => (excludePrivate ? rows.filter((entry) => !entry.originPrivate) : rows)),
    ),
  );
  const shown = new Set<string>();
  return Effect.fnUntraced(function* (source: HostItem, item: EnvelopeItem) {
    const ref = source.sourceRef;
    const subscriptionId = "subscriptionId" in ref ? ref.subscriptionId : undefined;
    const routineId = "routineId" in ref ? ref.routineId : undefined;
    if (!subscriptionId && !routineId && ref.source !== "subscription_review") return item;
    const entries = yield* loaded;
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
    const blocks = yield* Effect.try({
      try: () =>
        keys.flatMap((id) => {
          const matching = entries.filter(
            (entry) => entry.scope.kind === kind && entry.scope.id === id,
          );
          const relevance = memoryRelevance(matching, item.body);
          matching.sort(
            (a, b) =>
              (relevance.get(b.id) ?? 0) - (relevance.get(a.id) ?? 0) ||
              b.updatedAt - a.updatedAt ||
              a.id.localeCompare(b.id),
          );
          if (!budget) return [scopedMemoryBlock(kind, id, matching)];
          if (!matching.length) {
            const empty = scopedMemoryBlock(kind, id, []);
            return budget.include(`\n${empty}`) ? [empty] : [];
          }
          const selected: MemoryEntry[] = [];
          for (const entry of matching) {
            if (shown.has(entry.id)) continue;
            shown.add(entry.id);
            const block = scopedMemoryBlock(kind, id, [...selected, entry]);
            if (budget.fits(`\n${block}`)) selected.push(entry);
            else budget.omit();
          }
          if (!selected.length) return [];
          const block = scopedMemoryBlock(kind, id, selected);
          budget.require(`\n${block}`);
          return [block];
        }),
      catch: (cause) => new RuntimeWorkError({ cause }),
    });
    return blocks.length ? { ...item, body: [item.body, ...blocks].join("\n") } : item;
  });
});

export function scopedMemory(
  context: Parameters<typeof createScopedMemory>[0],
  agentId: string,
  source: HostItem,
  item: EnvelopeItem,
) {
  return createScopedMemory(context, agentId)(source, item);
}
