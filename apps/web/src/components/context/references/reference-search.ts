import type { ContextSearchBatchKind } from "@substrate/contracts/context/input";
import {
  isReferenceEntityKind,
  referenceKinds,
  type ReferenceKind,
  type ReferenceTab,
} from "@substrate/contracts/messaging/references";
import { recordTypes, type EntityType } from "@substrate/contracts/records";

import { useQueryClient } from "@tanstack/react-query";

import { useRef } from "react";

import { useOrganizationApps } from "@/components/workspace/organization-apps-context";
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

export function usePrefetchReferences(conversationId: string) {
  const { organizationId } = useWorkspaceScope();
  const apps = useOrganizationApps();
  const client = useQueryClient();
  const loaded = useRef(false);
  return () => {
    if (!apps.ready || loaded.current) return;
    loaded.current = true;
    const input = referenceSearchInput(
      { organizationId, conversationId, query: "" },
      "all",
      apps.entityEnabled,
    );
    client.query(searchOptions(input)).catch(() => {});
  };
}
