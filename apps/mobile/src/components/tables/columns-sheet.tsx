import { canTitleRows, type TableColumn } from "@substrate/contracts/tables/input";

import { useRef } from "react";
import { View } from "react-native";

import { CheckMark } from "./check-box";
import { columnTypeLabels } from "./column-form";
import {
  BottomSheet,
  BottomSheetHeader,
  BottomSheetScrollView,
  BottomSheetTitle,
  type BottomSheetHandle,
} from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { SelectField } from "@/features/records/ui/fields";
import { Row } from "@/features/records/ui/rows";
import { Heading1, Plus } from "lucide-react-native";

/**
 * The web Columns popover: the row-title column, then each column to show or hide, with Edit for
 * people who can change the table.
 */
export function ColumnsSheet({
  columns,
  primaryColumnId,
  visible,
  editable,
  pending,
  onVisibleChange,
  onPrimaryChange,
  onEdit,
  onAdd,
  onClose,
}: {
  columns: TableColumn[];
  primaryColumnId: string | null;
  visible: string[];
  editable: boolean;
  pending: boolean;
  onVisibleChange: (visible: string[]) => void;
  onPrimaryChange: (columnId: string | null) => void;
  onEdit: (column: TableColumn) => void;
  onAdd: () => void;
  onClose: () => void;
}) {
  const sheet = useRef<BottomSheetHandle>(null);
  return (
    <BottomSheet ref={sheet} onClose={onClose} snapPoints={["88%"]}>
      <BottomSheetHeader>
        <BottomSheetTitle>Columns</BottomSheetTitle>
      </BottomSheetHeader>
      <BottomSheetScrollView contentContainerClassName="gap-3 pb-8">
        {editable ? (
          <View className="px-4">
            <SelectField
              label="Row title"
              value={primaryColumnId ?? ""}
              disabled={pending}
              choices={[
                { value: "", label: "No title" },
                ...columns
                  .filter(canTitleRows)
                  .map((column) => ({ value: column.id, label: column.name })),
              ]}
              onChange={(id) => onPrimaryChange(id || null)}
              description="Rows are named by this column in links, search and row details."
            />
          </View>
        ) : null}
        {columns.length === 0 ? (
          <Text className="px-4 text-sm text-muted-foreground">No columns yet.</Text>
        ) : null}
        <View className="border-t border-border">
          {columns.map((column) => {
            const shown = visible.includes(column.id);
            return (
              <Row
                key={column.id}
                title={column.name}
                subtitle={columnTypeLabels[column.type]}
                leading={<CheckMark checked={shown} />}
                accessibilityLabel={`${column.name}, ${shown ? "shown" : "hidden"}`}
                onPress={() => {
                  haptic("selection");
                  onVisibleChange(
                    shown ? visible.filter((id) => id !== column.id) : [...visible, column.id],
                  );
                }}
                trailing={
                  <>
                    {column.id === primaryColumnId ? (
                      <Icon
                        as={Heading1}
                        className="text-muted-foreground"
                        accessibilityLabel="Row title"
                      />
                    ) : null}
                    {editable ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        accessibilityLabel={`Edit ${column.name}`}
                        onPress={() => sheet.current?.close(() => onEdit(column))}
                      >
                        <Text>Edit</Text>
                      </Button>
                    ) : null}
                  </>
                }
              />
            );
          })}
        </View>
        {editable ? (
          <View className="px-4">
            <Button variant="outline" onPress={() => sheet.current?.close(onAdd)}>
              <Icon as={Plus} />
              <Text>Add column</Text>
            </Button>
          </View>
        ) : null}
      </BottomSheetScrollView>
    </BottomSheet>
  );
}
