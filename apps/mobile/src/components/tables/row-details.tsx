import { atLeast } from "@substrate/contracts/access/levels";
import { cellText, referenceLabel } from "@substrate/contracts/tables/cells";
import { cellReferences, type TableColumn } from "@substrate/contracts/tables/input";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";

import { CellEditSheet, type SaveCell } from "./cell-edit-sheet";
import { ReferenceIcon } from "./record-picker";
import { CrmActivityLog } from "@/components/crm/crm-activity";
import { RecordAttachments } from "@/components/crm/records/record-attachments";
import { RecordConnections } from "@/components/crm/records/record-connections";
import { RecordDiscussion } from "@/components/crm/records/record-discussion";
import { RecordDiscussions } from "@/components/crm/records/record-discussions";
import { haptic } from "@/components/ui/haptics";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { newRequestId } from "@/features/records/format";
import { recordLinkActions } from "@/features/records/record-links/record-tools";
import type { OnOpenConversation, OnOpenRecord } from "@/features/records/types";
import { DetailHeader } from "@/features/records/ui/layout";
import { Property, Row } from "@/features/records/ui/rows";
import { ConfirmSheet } from "@/features/records/ui/sheet";
import { ErrorState, LoadingRows } from "@/features/records/ui/states";
import { usePullRefresh } from "@/features/records/ui/use-pull-refresh";
import { useReadRecordNotifications } from "@/features/records/use-read-record";
import { tableQueries, useTablesWrite } from "@/features/tables/queries";
import type { TableDetail, TableRow } from "@/features/tables/requests";
import { openTable } from "@/features/tables/routes";
import { recordTargetFor } from "@/lib/navigation";
import { captureToast } from "@/lib/toast";
import type { QueryScope } from "@/queries/keys";
import { Table2 } from "lucide-react-native";

const nobody: never[] = [];

/**
 * A table row as a record: each column as a property you tap to edit with its type's editor,
 * then its files, discussion, connections, linked messages and history, as the web row sheet.
 */
export function RowDetails({
  scope,
  rowId,
  onClose,
  onOpenRecord,
  onOpenConversation,
}: {
  scope: QueryScope;
  rowId: string;
  onClose: () => void;
  onOpenRecord: OnOpenRecord;
  onOpenConversation?: OnOpenConversation;
}) {
  useReadRecordNotifications(scope.organizationId, rowId);
  const row = useQuery(tableQueries.row(scope, rowId));
  const tableId = row.data?.tableEntityId;
  const table = useQuery({ ...tableQueries.table(scope, tableId ?? ""), enabled: !!tableId });
  const failure = row.error ?? table.error;
  if (failure)
    return (
      <View className="flex-1 bg-surface">
        <DetailHeader kind="Table row" title="Could not open row" icon={Table2} onClose={onClose} />
        <ErrorState
          error={failure}
          noun="this row"
          onRetry={() => {
            void row.refetch();
            if (tableId) void table.refetch();
          }}
        />
      </View>
    );
  if (!row.data || !table.data)
    return (
      <View className="flex-1 bg-surface">
        <DetailHeader kind="Table row" title="Loading…" icon={Table2} onClose={onClose} />
        <LoadingRows label="Loading row" />
      </View>
    );
  return (
    <RowRecord
      scope={scope}
      row={row.data}
      table={table.data.table}
      refetch={() => Promise.all([row.refetch(), table.refetch()])}
      onClose={onClose}
      onOpenRecord={onOpenRecord}
      onOpenConversation={onOpenConversation}
    />
  );
}

function RowRecord({
  scope,
  row,
  table,
  refetch,
  onClose,
  onOpenRecord,
  onOpenConversation,
}: {
  scope: QueryScope;
  row: TableRow;
  table: TableDetail;
  refetch: () => Promise<unknown>;
  onClose: () => void;
  onOpenRecord: OnOpenRecord;
  onOpenConversation?: OnOpenConversation;
}) {
  const editable = atLeast(table.level, "edit");
  const assigns = table.columns.some((column) => column.type === "actor");
  const people = useQuery({
    ...tableQueries.people(scope, table.entityId),
    enabled: assigns,
  });
  const actors = people.data ?? nobody;
  const write = useTablesWrite(scope);
  const pull = usePullRefresh(refetch);
  const [editing, setEditing] = useState<TableColumn | null>(null);
  const [deleting, setDeleting] = useState(false);
  const saveCell: SaveCell = ({ rowId, expectedVersion, expectedSchemaVersion, columnId, value }) =>
    write.mutateAsync({
      action: "mutateRows",
      organizationId: scope.organizationId,
      tableId: table.entityId,
      requestId: newRequestId(),
      expectedSchemaVersion,
      mutations: [
        {
          action: "update",
          rowId,
          expectedVersion,
          ...(value === undefined ? { clear: [columnId] } : { set: { [columnId]: value } }),
        },
      ],
    });
  const toggle = (column: TableColumn, checked: boolean) => {
    haptic("selection");
    const feedback = captureToast();
    saveCell({
      rowId: row.entityId,
      expectedVersion: row.version,
      expectedSchemaVersion: table.schemaVersion,
      columnId: column.id,
      value: checked,
    }).catch(() => feedback.error("Your change couldn’t be saved. Try again."));
  };
  return (
    <View className="flex-1 bg-surface" testID="row-detail">
      <DetailHeader
        kind={table.name}
        title={row.title}
        icon={Table2}
        onClose={onClose}
        actions={[
          ...recordLinkActions(scope.organizationId, {
            kind: "table_row",
            id: row.entityId,
            location: table.entityId,
          }),
          ...(editable
            ? [{ label: "Delete row", destructive: true, onPress: () => setDeleting(true) }]
            : []),
        ]}
      />
      <ScrollView refreshControl={<RefreshControl {...pull} />}>
        <View className="mt-2">
          <Property label="Table" value={table.name} onPress={() => openTable(table.entityId)} />
          <Property label="Row" value={row.entityId} />
          {table.columns.map((column) => {
            const value = row.values[column.id];
            if (column.type === "checkbox")
              return (
                <View key={column.id} className="min-h-8 flex-row items-center gap-2 px-4 py-1.5">
                  <Text className="w-28 text-sm text-muted-foreground">{column.name}</Text>
                  <View className="flex-1">
                    <Switch
                      checked={value === true}
                      disabled={!editable || write.isPending}
                      onCheckedChange={(checked) => toggle(column, checked)}
                      accessibilityLabel={column.name}
                    />
                  </View>
                </View>
              );
            const references = column.type === "record" ? cellReferences(value) : [];
            return (
              <View key={column.id}>
                <Property
                  label={column.name}
                  value={value === undefined ? null : cellText(column, value, actors)}
                  onPress={editable ? () => setEditing(column) : undefined}
                />
                {references.map((reference) => (
                  <Row
                    key={reference.entityId}
                    title={referenceLabel(reference)}
                    leading={<ReferenceIcon reference={reference} />}
                    chevron={reference.title !== null}
                    onPress={
                      reference.title === null
                        ? undefined
                        : () =>
                            onOpenRecord(recordTargetFor(reference.entityType, reference.entityId))
                    }
                  />
                ))}
              </View>
            );
          })}
        </View>
        <RecordAttachments
          scope={scope}
          target={{ organizationId: scope.organizationId, entityId: row.entityId }}
          editable={editable}
          noun="row"
        />
        <RecordDiscussion
          scope={scope}
          entityId={row.entityId}
          onOpenConversation={onOpenConversation}
          onOpenRecord={onOpenRecord}
        />
        <RecordConnections
          scope={scope}
          entityId={row.entityId}
          structure={false}
          editable={editable}
          onOpenRecord={onOpenRecord}
        />
        <RecordDiscussions
          scope={scope}
          entityId={row.entityId}
          label="Linked messages"
          onOpenConversation={onOpenConversation}
        />
        <CrmActivityLog scope={scope} entityId={row.entityId} />
        <View className="h-10" />
      </ScrollView>
      {editing ? (
        <CellEditSheet
          scope={scope}
          column={editing}
          row={row}
          schemaVersion={table.schemaVersion}
          actors={actors}
          onSave={saveCell}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {deleting ? (
        <ConfirmSheet
          destructive
          title="Delete row?"
          description={`Delete row ${row.entityId}? A stale row version will stop this action.`}
          confirmLabel="Delete row"
          pending={write.isPending}
          error={write.error}
          onCancel={() => {
            write.reset();
            setDeleting(false);
          }}
          onConfirm={() =>
            write.mutate(
              {
                action: "mutateRows",
                organizationId: scope.organizationId,
                tableId: table.entityId,
                requestId: newRequestId(),
                expectedSchemaVersion: table.schemaVersion,
                mutations: [
                  { action: "delete", rowId: row.entityId, expectedVersion: row.version },
                ],
              },
              {
                onSuccess: () => {
                  setDeleting(false);
                  onClose();
                },
              },
            )
          }
        />
      ) : null}
    </View>
  );
}
