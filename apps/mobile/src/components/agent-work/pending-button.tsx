import { ActivityIndicator } from "react-native";

import { Button, type ButtonProps } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { useTheme } from "@/theme/provider";
import type { LucideIcon } from "lucide-react-native";

/**
 * A button whose action is running: it keeps its label, shows a spinner and ignores presses, as
 * the web `PendingButton`.
 */
export function PendingButton({
  pending = false,
  label,
  icon,
  trailingIcon,
  disabled,
  variant,
  ...props
}: Omit<ButtonProps, "children"> & {
  pending?: boolean;
  label: string;
  icon?: LucideIcon;
  trailingIcon?: LucideIcon;
}) {
  const { colors } = useTheme();
  const solid = variant === "default" || variant === undefined || variant === "destructive";
  return (
    <Button
      variant={variant}
      disabled={disabled || pending}
      accessibilityState={{ busy: pending, disabled: !!(disabled || pending) }}
      accessibilityLabel={label}
      {...props}
    >
      {pending ? (
        <ActivityIndicator
          size="small"
          color={solid ? colors["primary-foreground"] : colors["muted-foreground"]}
        />
      ) : null}
      {!pending && icon ? <Icon as={icon} className="size-4" /> : null}
      <Text>{label}</Text>
      {trailingIcon ? <Icon as={trailingIcon} className="size-4" /> : null}
    </Button>
  );
}
