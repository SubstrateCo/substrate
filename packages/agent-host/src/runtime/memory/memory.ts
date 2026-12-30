import type { NativeSessionRow } from "@substrate/client-storage/agent-work";
import type { EnvelopeItem, MemoryEntry } from "@substrate/contracts/agent-work";
import type { HostItem, HostSession } from "@substrate/contracts/agent-work/control";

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

export function excludePrivateMemory(
  session: Pick<HostSession, "kind" | "origin" | "destination">,
) {
  return !!session.destination || (session.kind !== "dm" && !!session.origin);
}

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
  excludePrivate = false,
) {
  const org = context.organizationId;
  const now = context.now();
  const scopes = [{ kind: "profile" }, { kind: "notes" }] as const;
  const { memoryCursor: cursor, userAgentId } = native;
  const snapshot =
    profileAndNotes ??
    runtimeCall(() => context.store.memories.list(org, userAgentId, scopes, now));
  const delta =
    cursor === null
      ? { entries: yield* snapshot, removedIds: [] }
      : yield* runtimeCall(() =>
          context.store.memories.changedSince(org, userAgentId, ["profile", "notes"], cursor, now),
        );
  const visible = (entry: MemoryEntry) => !excludePrivate || !entry.originPrivate;
  const entries = delta.entries.filter(visible);
  let available: MemoryEntry[] = [];
  if (cursor !== null && query.trim()) {
    const changed = new Set([...delta.entries.map((entry) => entry.id), ...delta.removedIds]);
    available = (yield* snapshot).filter(
      (entry) => entry.scope.kind === "notes" && visible(entry) && !changed.has(entry.id),
    );
  }
  const restate = cursor === null && native.prefix?.includes("## What you remember");
  const profile = entries.filter((entry) => entry.scope.kind === "profile");
  const notes = entries.filter((entry) => entry.scope.kind === "notes");
  const relevance = memoryRelevance([...notes, ...available], query);
  const matches = (entry: MemoryEntry) => relevance.get(entry.id);
  const recall = available.filter(matches);
  const recalled = new Set(recall.map((entry) => entry.id));
  const render = (selected: MemoryEntry[]) =>
    renderMemoryChanges(selected, restate ? profile : [], delta.removedIds, recalled);
  return yield* Effect.try({
    try: () => {
      if (!budget) {
        const changes = restate
          ? entries.filter((entry) => entry.scope.kind !== "profile")
          : entries;
        return render([...changes, ...recall]) || null;
      }
      // Deliver changes before unchanged recall, even when recall ranks higher.
      const rank = byRelevance(relevance);
      const changed = cursor === null ? notes.filter(matches) : notes;
      const candidates = [...changed.sort(rank), ...recall.sort(rank)];
      return fitMemory(budget, restate ? [] : profile, candidates, render) || null;
    },
    catch: (cause) => new RuntimeWorkError({ cause }),
  });
});

function byRelevance(scores: Map<string, number>) {
  return (a: MemoryEntry, b: MemoryEntry) =>
    (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) ||
    b.updatedAt - a.updatedAt ||
    a.id.localeCompare(b.id);
}

/** Charge the last fitting rendering, including headings, separators and entry metadata. */
function fitMemory(
  budget: MemoryBudget,
  selected: MemoryEntry[],
  candidates: MemoryEntry[],
  render: (entries: MemoryEntry[]) => string,
) {
  let text = render(selected);
  if (!budget.fits(text)) budget.require(text);
  for (const entry of candidates) {
    const next = render([...selected, entry]);
    if (budget.fits(next)) {
      selected.push(entry);
      text = next;
    } else budget.omit();
  }
  budget.require(text);
  return text;
}

function renderMemoryChanges(
  entries: MemoryEntry[],
  rules: MemoryEntry[],
  removedIds: string[],
  recalled: Set<string>,
) {
  const relevant: string[] = [];
  const lines: string[] = [];
  for (const entry of entries) (recalled.has(entry.id) ? relevant : lines).push(memoryLine(entry));
  for (const id of removedIds) lines.push(`- [${id}]`);
  // The first turn of a session restates the owner's rules in the turn itself. The prefix holds
  // them too, but a harness that checks whether an action was asked for reads the conversation:
  // without this, it refuses work that only a remembered rule asks for.
  const blocks = [];
  if (rules.length)
    blocks.push(
      `Follow applicable owner preferences. Verify task and watch state from live records:\n${rules.map((entry) => `- ${entry.text}`).join("\n")}`,
    );
  if (lines.length) blocks.push(`Memory changed:\n${lines.join("\n")}`);
  if (relevant.length) blocks.push(`Relevant memory:\n${relevant.join("\n")}`);
  return blocks.join("\n");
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
    const scopeId = subscriptionId ?? routineId;
    const keys =
      ref.source === "subscription_review" ? (ref.subscriptions ?? []) : scopeId && [scopeId];
    if (!keys) return item;
    const entries = yield* loaded;
    const kind = routineId ? "routine" : "subscription";
    const blocks = yield* Effect.try({
      try: () =>
        keys.map((id) => {
          const matching = entries.filter(
            (entry) => entry.scope.kind === kind && entry.scope.id === id,
          );
          matching.sort(byRelevance(memoryRelevance(matching, item.body)));
          const render = (selected: MemoryEntry[]) => `\n${scopedMemoryBlock(kind, id, selected)}`;
          if (!budget) return render(matching);
          if (!matching.length) {
            const empty = render([]);
            return budget.include(empty) ? empty : "";
          }
          const candidates = matching.filter((entry) => {
            if (shown.has(entry.id)) return false;
            shown.add(entry.id);
            return true;
          });
          return fitMemory(budget, [], candidates, (selected) =>
            selected.length ? render(selected) : "",
          );
        }),
      catch: (cause) => new RuntimeWorkError({ cause }),
    });
    const suffix = blocks.join("");
    return suffix ? { ...item, body: item.body + suffix } : item;
  });
});
