import { requiredAppsForEntityType } from "@substrate/contracts/apps";
import { contextEntityTypes, type ContextEntityType } from "@substrate/contracts/context/input";
import { taskStatusLabels } from "@substrate/contracts/tasks";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { attachWork } from "../api/context";
import { settleLinks, type LinkableRecord } from "../references/linkable-records";
import { refreshWorkLinks } from "../references/work-links";
import { useMessagingScope } from "../scope";
import type { SearchResult } from "../types";
import { useContextSearch, useMessagingApps } from "./use-reference-search";

function detail(result: SearchResult) {
  return (
    [result.locationTitle, result.status && taskStatusLabels[result.status]]
      .filter(Boolean)
      .join(" · ") || undefined
  );
}

export function useLinkableKinds(organizationId: string) {
  const apps = useMessagingApps(organizationId);
  return {
    ...apps,
    kinds: contextEntityTypes.filter((kind) =>
      requiredAppsForEntityType(kind).every((app) => apps.enabled(app)),
    ),
  };
}

export function useLinkableRecords({
  organizationId,
  kind,
  query,
  enabled,
}: {
  organizationId: string;
  kind: ContextEntityType;
  query: string;
  enabled: boolean;
}) {
  const { rows, ...search } = useContextSearch(organizationId, query, enabled, (value) => ({
    organizationId,
    query: value,
    kind,
    editable: true,
  }));
  const records: LinkableRecord[] = rows.map((row) => ({
    id: row.id,
    kind,
    title: row.title,
    detail: detail(row),
  }));
  return { records, ...search };
}

export function useLinkRecords(organizationId: string, messageId: string) {
  const scope = useMessagingScope(organizationId);
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (records: LinkableRecord[]) => {
      const settled = await Promise.allSettled(
        records.map((record) => attachWork({ organizationId, messageId, entityId: record.id })),
      );
      return settleLinks(records, settled);
    },
    onSuccess: ({ linked }) =>
      linked.length
        ? refreshWorkLinks(
            client,
            scope,
            linked.map((record) => record.id),
          )
        : undefined,
  });
}
