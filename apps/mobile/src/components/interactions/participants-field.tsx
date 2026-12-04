import { View } from "react-native";

import { RecordPickerField } from "@/components/crm/records/record-picker";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import type { QueryScope } from "@/queries/keys";
import { X } from "lucide-react-native";

export type ParticipantChoice = { entityId: string; name: string };

/** The contacts an interaction was with: each chosen contact, and a picker that adds another. */
export function ParticipantsField({
  scope,
  value,
  onChange,
}: {
  scope: QueryScope;
  value: ParticipantChoice[];
  onChange: (value: ParticipantChoice[]) => void;
}) {
  return (
    <View className="gap-2">
      {value.map((participant) => (
        <View
          key={participant.entityId}
          className="flex-row items-center justify-between rounded-md border border-border px-3 py-1"
        >
          <Text className="flex-1 text-sm" numberOfLines={1}>
            {participant.name}
          </Text>
          <Button
            variant="ghost"
            size="icon"
            accessibilityLabel={`Remove ${participant.name}`}
            onPress={() =>
              onChange(value.filter((other) => other.entityId !== participant.entityId))
            }
          >
            <Icon as={X} className="size-4 text-muted-foreground" />
          </Button>
        </View>
      ))}
      <RecordPickerField
        // A new key clears the picker after each choice.
        key={value.length}
        scope={scope}
        kind="contacts"
        label={value.length ? "Add contact" : "Contact"}
        value={null}
        allowNone={false}
        onChange={(entityId, name) => {
          if (!entityId || value.some((other) => other.entityId === entityId)) return;
          onChange([...value, { entityId, name: name ?? "Contact" }]);
        }}
      />
    </View>
  );
}
