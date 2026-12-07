import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { View } from "react-native";

import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { CircleAlert, CircleCheck } from "lucide-react-native";

/**
 * A form's result line, as the web `FormMessage`: an error with its safe copy, or a success.
 * `errorDescription` is the fallback for failures that have no words for people.
 */
export function FormMessage({
  error,
  message,
  errorDescription,
}: {
  error?: Error | string | null;
  message?: string;
  errorDescription?: string;
}) {
  if (!error && !message) return null;
  const content =
    error instanceof Error ? actionErrorMessage(error, errorDescription) : error || message;
  return (
    <View
      role={error ? "alert" : "status"}
      accessibilityLiveRegion="polite"
      className={cn(
        "flex-row items-start gap-2.5 rounded-lg border p-3",
        error ? "border-destructive/20 bg-destructive/5" : "border-success/20 bg-success/5",
      )}
    >
      <Icon
        as={error ? CircleAlert : CircleCheck}
        className={cn("mt-0.5 size-4", error ? "text-destructive" : "text-success")}
      />
      <Text className={cn("flex-1 text-sm", error ? "text-destructive/90" : "text-success")}>
        {content}
      </Text>
    </View>
  );
}
