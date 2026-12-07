import { recordTypes } from "@substrate/contracts/records";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useState } from "react";
import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { crmQueries } from "@/features/records/crm/crm-queries";
import { refreshRecordWrite } from "@/features/records/invalidation";
import { recordRequests } from "@/features/records/requests";
import type { OnOpenRecord } from "@/features/records/types";
import { SelectField, TextField } from "@/features/records/ui/fields";
import { useDebounced } from "@/features/records/ui/layout";
import { DetailSection, Row } from "@/features/records/ui/rows";
import { ActionSheet, ConfirmSheet, FormSheet } from "@/features/records/ui/sheet";
import { SectionQuery, MutationError } from "@/features/records/ui/states";
import { recordTargetFor } from "@/lib/navigation";
import type { QueryScope } from "@/queries/keys";

type LinkedRecord = NonNullable<
  Awaited<ReturnType<typeof recordRequests.related>>["links"]
>["items"][number];

/**
 * A record's related records, as the web related panel: Structure (when it has structural
 * neighbors or an action) and Linked records, each paged 20 at a time.
 */
export function RecordConnections({
  scope,
  entityId,
  editable = false,
  structure = true,
  excludeRelations,
  structureAction,
  describeStructure,
  onStructureSelect,
  onOpenRecord,
}: {
  scope: QueryScope;
  entityId: string;
  editable?: boolean;
  structure?: boolean;
  /** Relations another section already shows, such as a task's blocks and duplicates. */
  excludeRelations?: readonly string[];
  structureAction?: { label: string; onPress: () => void };
  describeStructure?: (record: LinkedRecord) => string | undefined;
  /** A structure row's own menu, such as an affiliation's; other rows open their record. */
  onStructureSelect?: (record: LinkedRecord) => boolean;
  onOpenRecord: OnOpenRecord;
}) {
  return (
    <View testID="record-connections">
      {structure ? (
        <RelatedGroup
          scope={scope}
          entityId={entityId}
          group="structure"
          title="Structure"
          action={structureAction}
          describe={describeStructure}
          onSelect={onStructureSelect}
          onOpenRecord={onOpenRecord}
        />
      ) : null}
      <RelatedGroup
        scope={scope}
        entityId={entityId}
        group="links"
        title="Linked records"
        editable={editable}
        excludeRelations={excludeRelations}
        onOpenRecord={onOpenRecord}
      />
    </View>
  );
}

function RelatedGroup({
  scope,
  entityId,
  group,
  title,
  editable = false,
  excludeRelations,
  action,
  describe,
  onSelect,
  onOpenRecord,
}: {
  scope: QueryScope;
  entityId: string;
  group: "structure" | "links";
  title: string;
  editable?: boolean;
  excludeRelations?: readonly string[];
  action?: { label: string; onPress: () => void };
  describe?: (record: LinkedRecord) => string | undefined;
  onSelect?: (record: LinkedRecord) => boolean;
  onOpenRecord: OnOpenRecord;
}) {
  const query = useInfiniteQuery(crmQueries.related(scope, entityId, group));
  const client = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<LinkedRecord | null>(null);
  const [removing, setRemoving] = useState<LinkedRecord | null>(null);
  const write = useMutation({
    mutationFn: (otherEntityId: string) =>
      recordRequests.removeRecordLink({
        organizationId: scope.organizationId,
        entityId,
        otherEntityId,
      }),
    onSuccess: (_result, otherEntityId) => {
      setRemoving(null);
      return refreshRecordWrite(client, scope, {
        family: "links",
        entityIds: [entityId, otherEntityId],
      });
    },
  });
  const rows = (query.data?.pages.flatMap((page) => page.items) ?? []).filter(
    (row) => !excludeRelations?.includes(row.relation),
  );
  // Structure is useful only when the record has structural neighbors.
  if (group === "structure" && !action && (query.isPending || (query.isSuccess && !rows.length)))
    return null;
  const open = (row: LinkedRecord) => {
    onOpenRecord(recordTargetFor(row.entityType, row.entityId, row.location));
  };
  const sectionAction =
    action ?? (editable ? { label: "Link record", onPress: () => setAdding(true) } : undefined);
  return (
    <DetailSection title={title} count={rows.length || undefined} action={sectionAction}>
      <SectionQuery
        pending={query.isPending}
        error={query.isFetchNextPageError ? null : query.error}
        noun={title.toLowerCase()}
        onRetry={() => void query.refetch()}
        emptyText={rows.length ? null : "No linked records"}
      >
        {rows.map((row) => (
          <Row
            key={`${row.relation}:${row.entityId}`}
            title={row.title}
            subtitle={describe?.(row) ?? recordTypes[row.entityType].label}
            chevron
            onPress={() => {
              if (onSelect?.(row)) return;
              // People change only their own related_to links here.
              if (editable && row.relation === "related_to") setSelected(row);
              else open(row);
            }}
          />
        ))}
        {query.hasNextPage || query.isFetchNextPageError ? (
          <Button
            variant="ghost"
            size="sm"
            className="m-2 self-start"
            disabled={query.isFetchingNextPage}
            onPress={() => void query.fetchNextPage()}
          >
            <Text>{query.isFetchNextPageError ? "Try again" : "Show more"}</Text>
          </Button>
        ) : null}
      </SectionQuery>
      {selected ? (
        <ActionSheet
          title={selected.title}
          onClose={() => setSelected(null)}
          actions={[
            { label: "Open linked record", onPress: () => open(selected) },
            {
              label: "Remove record link",
              destructive: true,
              onPress: () => {
                write.reset();
                setRemoving(selected);
              },
            },
          ]}
        />
      ) : null}
      {removing ? (
        <ConfirmSheet
          title="Remove this record link?"
          description="Neither record is deleted. Access and structural relationships stay unchanged."
          confirmLabel="Remove link"
          destructive
          pending={write.isPending}
          error={write.error}
          onCancel={() => setRemoving(null)}
          onConfirm={() => write.mutate(removing.entityId)}
        />
      ) : null}
      {adding ? (
        <LinkForm
          scope={scope}
          entityId={entityId}
          existing={rows.map((row) => row.entityId)}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </DetailSection>
  );
}

function LinkForm({
  scope,
  entityId,
  existing,
  onClose,
}: {
  scope: QueryScope;
  entityId: string;
  existing: string[];
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const [target, setTarget] = useState<string | null>(null);
  const term = useDebounced(search);
  const query = useQuery(crmQueries.linkTargets(scope, term));
  const client = useQueryClient();
  const write = useMutation({
    mutationFn: (otherEntityId: string) =>
      recordRequests.addRecordLink({
        organizationId: scope.organizationId,
        entityId,
        otherEntityId,
      }),
    onSuccess: async (_result, otherEntityId) => {
      await refreshRecordWrite(client, scope, {
        family: "links",
        entityIds: [entityId, otherEntityId],
      });
      onClose();
    },
  });
  return (
    <FormSheet
      title="Link record"
      description="Adds context, not membership or access. Each record keeps its own permissions."
      saveLabel="Link"
      dirty={!!target}
      canSave={!!target}
      pending={write.isPending}
      error={write.error}
      onClose={onClose}
      onSave={() => {
        if (target) write.mutate(target);
      }}
    >
      <TextField label="Search records" value={search} onChange={setSearch} maxLength={200} />
      <MutationError error={query.error} />
      <SelectField
        label="Record"
        value={target}
        onChange={setTarget}
        loading={query.isPending}
        searchable
        choices={(query.data ?? [])
          .filter((row) => row.id !== entityId && !existing.includes(row.id))
          .map((row) => ({
            value: row.id,
            label: row.title,
            description: row.kind.replaceAll("_", " "),
          }))}
        description="Search by name to find more records."
      />
    </FormSheet>
  );
}
