import type { ContextSearchBatchKind, ContextSearchKind } from "@substrate/contracts/context/input";
import {
  isReferenceEntityKind,
  referenceKinds,
  type ReferenceKind,
  type ReferenceTab,
} from "@substrate/contracts/messaging/references";
import { recordTypes, type EntityType } from "@substrate/contracts/records";

import { useQueryClient } from "@tanstack/react-query";

import { useRef } from "react";

import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { searchOptions, type SearchInput } from "@/queries/context/search";

export const mixedLimit = 5;
/** Kinds the All tab mixes: people, agents and every record type that search finds. */
export type MixedKind = Extract<ReferenceKind, ContextSearchBatchKind>;

const searchedKinds = referenceKinds.filter(
  (kind): kind is MixedKind =>
    kind === "person" ||
    kind === "agent" ||
    (isReferenceEntityKind(kind) && recordTypes[kind].search),
);

/** The kinds a reference can name in this workspace: people, agents and enabled record types. */
export function mixedKinds(entityEnabled: (type: EntityType) => boolean): MixedKind[] {
  return searchedKinds.filter((kind) => !isReferenceEntityKind(kind) || entityEnabled(kind));
}

export function referenceSearchInput(
  scope: { organizationId: string; conversationId: string; query: string },
  kind: ReferenceTab,
  entityEnabled: (type: EntityType) => boolean,
): SearchInput {
  if (kind === "all") return { ...scope, kinds: mixedKinds(entityEnabled), limit: mixedLimit };
  if (kind === "channel" || kind === "thread") return { ...scope, kind };
  return { ...scope, kinds: [kind] };
}

export function referencePrefetchKind(event: {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}): ReferenceTab | undefined {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === "@") return "all";
  if (event.key === "#") return "channel";
}

export function usePrefetchReferences(conversationId: string) {
  const { organizationId } = useWorkspaceScope();
  const apps = useOrganizationApps();
  const client = useQueryClient();
  const loaded = useRef(new Set<ReferenceTab>());
  return (event: Parameters<typeof referencePrefetchKind>[0]) => {
    const kind = referencePrefetchKind(event);
    if (!kind || !apps.ready || loaded.current.has(kind)) return;
    loaded.current.add(kind);
    const input = referenceSearchInput(
      { organizationId, conversationId, query: "" },
      kind,
      apps.entityEnabled,
    );
    client.query(searchOptions(input)).catch(() => {});
  };
}

export function narrowedSuggestions<T extends { kind: ContextSearchKind; title: string }>(
  rows: readonly T[] | undefined,
  kinds: readonly ReferenceKind[],
  query: string,
): T[] | undefined {
  if (!rows) return undefined;
  const text = query.trim().toLowerCase();
  return rows.filter(
    (row) => kinds.some((kind) => kind === row.kind) && row.title.toLowerCase().includes(text),
  );
}
