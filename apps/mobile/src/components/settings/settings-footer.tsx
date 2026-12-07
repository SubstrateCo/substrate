import { ActivityIndicator, View } from "react-native";

import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { useTheme } from "@/theme";

/**
 * The save line of a settings card, as the web `SettingsFooter`: whether changes are saved, or
 * the failure, then Discard while there are edits and Save.
 */
export function SettingsFooter({
  dirty,
  pending = false,
  error,
  onSave,
  onDiscard,
}: {
  dirty: boolean;
  pending?: boolean;
  error?: string;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const { colors } = useTheme();
  return (
    <View className="flex-row flex-wrap items-center justify-end gap-x-3 gap-y-2">
      <View className="mr-auto min-w-0 flex-1">
        {error ? (
          <Text role="alert" className="text-sm text-destructive">
            {error}
          </Text>
        ) : (
          <Text role="status" className="text-sm text-muted-foreground">
            {dirty ? "Unsaved changes" : "All changes saved"}
          </Text>
        )}
      </View>
      <View className="flex-row gap-2">
        {dirty ? (
          <Button variant="outline" size="sm" disabled={pending} onPress={onDiscard}>
            <Text>Discard</Text>
          </Button>
        ) : null}
        <Button
          size="sm"
          disabled={pending || !dirty}
          accessibilityState={{ busy: pending }}
          onPress={onSave}
        >
          {pending ? <ActivityIndicator size="small" color={colors["primary-foreground"]} /> : null}
          <Text>Save</Text>
        </Button>
      </View>
    </View>
  );
}
