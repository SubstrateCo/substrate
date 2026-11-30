import { appEnabled, requiredAppsForEntityType, type AppId } from "@substrate/contracts/apps";
import type { ContextSearchBatchKind } from "@substrate/contracts/context/input";
import { readResult } from "@substrate/contracts/http-result";
import {
  isReferenceEntityKind,
  referenceKinds,
  type ReferenceKind,
  type ReferenceTab,
} from "@substrate/contracts/messaging/references";
import { recordTypes, type EntityType } from "@substrate/contracts/records";

import { useQuery } from "@tanstack/react-query";

import { useEffect, useState } from "react";

import { searchContext, type SearchInput } from "../api/context";
import { messagingKeys } from "../keys";
import { useMessagingScope } from "../scope";
import { api } from "@/api/client";

const mixedLimit = 5;
const debounceMs = 200;

export function useDebounced<T>(value: T) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), debounceMs);
    return () => clearTimeout(timer);
  }, [value]);
  return { value: debounced, pending: debounced !== value };
}

export function useMessagingApps(organizationId: string) {
  const scope = useMessagingScope(organizationId);
  const apps = useQuery({
    queryKey: messagingKeys.apps(scope),
    queryFn: ({ signal }) =>
      readResult(
        api.organizations.apps.$get(
          { query: { organizationId: scope.organizationId } },
          { init: { signal } },
        ),
      ),
    staleTime: 30_000,
    retry: false,
  });
  return {
    ready: apps.isSuccess,
    loading: apps.isPending,
    error: apps.error,
    retry: () => void apps.refetch(),
    enabled: (app: AppId) => !!apps.data && appEnabled(apps.data.enabledApps, app),
    entityEnabled: (type: EntityType) =>
      !!apps.data &&
      requiredAppsForEntityType(type).every((app) => appEnabled(apps.data.enabledApps, app)),
  };
}

/** Kinds the All tab mixes: people, agents and every record type that search finds. */
type MixedKind = Extract<ReferenceKind, ContextSearchBatchKind>;
const searchedKinds = referenceKinds.filter(
  (kind): kind is MixedKind =>
    kind === "person" ||
    kind === "agent" ||
    (isReferenceEntityKind(kind) && recordTypes[kind].search),
);

function mixedKinds(entityEnabled: (type: EntityType) => boolean) {
  return searchedKinds.filter((kind) => !isReferenceEntityKind(kind) || entityEnabled(kind));
}

export function referenceTabs(
  trigger: "@" | "#",
  entityEnabled: (type: EntityType) => boolean,
): ReferenceTab[] {
  if (trigger === "#") return ["channel", "thread"];
  return ["all", ...mixedKinds(entityEnabled)];
}

export function useReferenceSearch({
  organizationId,
  conversationId,
  query,
  tab,
  entityEnabled,
  enabled,
}: {
  organizationId: string;
  conversationId: string;
  query: string;
  tab: ReferenceTab;
  entityEnabled: (type: EntityType) => boolean;
  enabled: boolean;
}) {
  const scope = useMessagingScope(organizationId);
  const debounced = useDebounced(query);
  const mixed = mixedKinds(entityEnabled);
  const input: SearchInput = {
    organizationId,
    conversationId,
    query: debounced.value,
    ...(tab === "all" ? { kinds: mixed, limit: mixedLimit } : { kind: tab }),
  };
  const result = useQuery({
    queryKey: messagingKeys.search(scope, input),
    queryFn: ({ signal }) => searchContext(input, signal),
    enabled: enabled && !debounced.pending,
    retry: false,
  });
  const rows = (result.data ?? []).flatMap((row) => {
    const kind = tab === "all" ? mixed.find((item) => item === row.kind) : tab;
    return kind ? [{ ...row, kind }] : [];
  });
  return {
    rows: debounced.pending ? [] : rows,
    loading: debounced.pending || result.isPending,
    error: debounced.pending ? null : result.error,
    retry: () => void result.refetch(),
  };
}
