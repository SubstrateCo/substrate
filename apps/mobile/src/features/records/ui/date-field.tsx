import { useId } from "react";
import { View } from "react-native";

import { dateOnlyToDate, dateToDateOnly } from "./date-only";
import { DateTimeField } from "@/components/ui/date-time-field";
import { Label } from "@/components/ui/label";
import { Text } from "@/components/ui/text";

/** A date-only field (`YYYY-MM-DD`) on the platform date picker. Clearing it sets "". */
export function DateField({
  label,
  value,
  onChange,
  description,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  description?: string;
}) {
  const id = useId();
  return (
    <View className="gap-1.5">
      <Label nativeID={id}>{label}</Label>
      <DateTimeField
        mode="date"
        label={label}
        value={dateOnlyToDate(value)}
        onChange={(date) => onChange(date ? dateToDateOnly(date) : "")}
        placeholder="No date"
        clearable
      />
      <Text className="text-xs text-muted-foreground">
        {description ?? "Leave empty for no date."}
      </Text>
    </View>
  );
}
