import { formatShortDate } from "@substrate/contracts/format/date";

import { View } from "react-native";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { Archive, RotateCcw } from "lucide-react-native";

const effects = {
  project: { restore: "Restore project", readOnly: "This project and its tasks are read-only." },
  task: { restore: "Restore task", readOnly: "This task is read-only." },
};

/** The archive banner of a project or a task, with the one action that restores it. */
export function ArchivedNotice({
  kind,
  archivedAt,
  archivedBy,
  restorePending = false,
  onRestore,
}: {
  kind: keyof typeof effects;
  archivedAt: string;
  archivedBy?: string;
  restorePending?: boolean;
  onRestore?: () => void;
}) {
  const copy = effects[kind];
  return (
    <View
      accessibilityRole="summary"
      className="gap-2 rounded-lg border border-border bg-inset px-3 py-2.5"
    >
      <View className="flex-row gap-2">
        <Icon as={Archive} className="mt-0.5 size-4 text-muted-foreground" />
        <Text className="flex-1 text-sm">
          Archived {archivedBy ? `by ${archivedBy} ` : ""}on {formatShortDate(archivedAt)}.{" "}
          {copy.readOnly}
        </Text>
      </View>
      {onRestore ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          disabled={restorePending}
          onPress={onRestore}
        >
          <Icon as={RotateCcw} className="size-4 text-foreground" />
          <Text>{copy.restore}</Text>
        </Button>
      ) : null}
    </View>
  );
}
