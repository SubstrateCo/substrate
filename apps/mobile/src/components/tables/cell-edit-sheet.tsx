import { cellText, draftCellValue } from "@substrate/contracts/tables/cells";
import {
  cellReferences,
  writtenCellValue,
  type CellValue,
  type ReadCellValue,
  type TableColumn,
} from "@substrate/contracts/tables/input";

import { useMutation } from "@tanstack/react-query";

import { useState } from "react";
import { View } from "react-native";

import { CellEditor } from "./cell-editor";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Text } from "@/components/ui/text";
import { FormSheet } from "@/features/records/ui/sheet";
import type { TableActor } from "@/features/tables/requests";
import type { QueryScope } from "@/queries/keys";

export type SaveCell = (input: {
  rowId: string;
  expectedVersion: number;
  expectedSchemaVersion: number;
  columnId: string;
  value: CellValue | undefined;
}) => Promise<unknown>;

/** The row a cell belongs to, as a rows page or a row read returns it. */
export type CellRow = {
  entityId: string;
  title: string;
  version: number;
  values: Record<string, ReadCellValue>;
};

type CellDraft = { value: CellValue | undefined; version: number; schemaVersion: number };

/**
 * Edits one cell, as the web cell dialog: only this cell changes. When the row or the table's
 * schema changes while the sheet is open, the draft stays and saving stops until it is reloaded.
 */
export function CellEditSheet({
  scope,
  column,
  row,
  schemaVersion,
  actors,
  onSave,
  onClose,
}: {
  scope: QueryScope;
  column: TableColumn;
  row: CellRow;
  schemaVersion: number;
  actors: readonly TableActor[];
  onSave: SaveCell;
  onClose: () => void;
}) {
  const value = row.values[column.id];
  const initial = (): CellDraft => ({
    value: writtenCellValue(value),
    version: row.version,
    schemaVersion,
  });
  const [draft, setDraft] = useState(initial);
  const [start] = useState(() => JSON.stringify(writtenCellValue(value) ?? null));
  const [invalid, setInvalid] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async ({ draft, next }: { draft: CellDraft; next: CellValue | undefined }) =>
      onSave({
        rowId: row.entityId,
        expectedVersion: draft.version,
        expectedSchemaVersion: draft.schemaVersion,
        columnId: column.id,
        value: next,
      }),
    onSuccess: () => {
      haptic("success");
      onClose();
    },
  });
  const stale = row.version !== draft.version || schemaVersion !== draft.schemaVersion;
  const text = cellText(column, value, actors);
  return (
    <FormSheet
      title={`Edit ${column.name}`}
      description={`${row.title}. Only this cell will change.`}
      saveLabel="Save value"
      dirty={JSON.stringify(draft.value ?? null) !== start}
      pending={save.isPending}
      canSave={!stale}
      error={save.error}
      snapPoints={column.type === "record" || column.type === "actor" ? ["88%"] : undefined}
      onSave={() => {
        if (stale) return;
        try {
          save.mutate({ draft, next: draftCellValue(column, draft.value) });
          setInvalid(null);
        } catch (error) {
          setInvalid(error instanceof Error ? error.message : "Enter a valid value.");
        }
      }}
      onClose={onClose}
    >
      <CellEditor
        scope={scope}
        column={column}
        value={draft.value}
        references={cellReferences(value)}
        actors={actors}
        onChange={(next) => setDraft({ ...draft, value: next })}
      />
      {invalid ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {invalid}
        </Text>
      ) : null}
      {column.type === "number" ? (
        <Text className="text-sm text-muted-foreground">
          {column.format === "percent" ? "Enter the raw fraction: 0.25 means 25%. " : ""}The editor
          preserves the full stored precision.
        </Text>
      ) : null}
      <Button variant="outline" size="sm" onPress={() => setDraft({ ...draft, value: undefined })}>
        <Text>Clear value</Text>
      </Button>
      {stale ? (
        <View className="gap-2">
          <Text accessibilityRole="alert" className="text-sm text-muted-foreground">
            This row or its schema changed. Your draft has not been saved. Current value: {text}
          </Text>
          <Button
            variant="outline"
            onPress={() => {
              setDraft(initial());
              save.reset();
            }}
          >
            <Text>Discard draft and load latest</Text>
          </Button>
        </View>
      ) : null}
    </FormSheet>
  );
}
