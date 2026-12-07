import { Children, Fragment, type ReactNode } from "react";
import { View } from "react-native";

import { Heading } from "@/components/ui/heading";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { ChevronRight, type LucideIcon } from "lucide-react-native";

/** A titled group of settings rows in one bordered card, like the web `SettingsList`. */
export function SettingsSection({
  title,
  description,
  actions,
  children,
  className,
}: {
  title?: string;
  description?: string;
  /** One tool for the whole section, such as an add button, beside the title. */
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const rows = Children.toArray(children);
  return (
    <View className={cn("gap-3", className)}>
      {title || actions ? (
        <View className="flex-row items-start gap-4">
          <View className="flex-1 gap-1">
            {title ? <Heading variant="title">{title}</Heading> : null}
            {description ? (
              <Text className="text-sm text-muted-foreground">{description}</Text>
            ) : null}
          </View>
          {actions ? <View className="flex-row items-center gap-2">{actions}</View> : null}
        </View>
      ) : null}
      <View className="overflow-hidden rounded-xl border border-border bg-card">
        {rows.map((row, index) => (
          <Fragment key={index}>
            {index ? <View className="h-px bg-border" /> : null}
            {row}
          </Fragment>
        ))}
      </View>
    </View>
  );
}

/**
 * One setting, as the web `SettingsRow` (an `Item`): a 14px medium label with an optional icon,
 * description, and value. With `onPress` the row is a
 * button that leads somewhere (a chevron shows it); with `trailing` it holds its own control, such
 * as a `Switch`.
 */
export function SettingsRow({
  label,
  description,
  icon,
  value,
  trailing,
  destructive = false,
  disabled = false,
  onPress,
}: {
  label: string;
  description?: string;
  icon?: LucideIcon;
  value?: string;
  trailing?: ReactNode;
  destructive?: boolean;
  disabled?: boolean;
  onPress?: () => void;
}) {
  const body = (
    <>
      {icon ? (
        <Icon
          as={icon}
          className={cn("size-4", destructive ? "text-destructive" : "text-muted-foreground")}
        />
      ) : null}
      <View className="min-w-0 flex-1 gap-1">
        <Text
          className={cn("text-sm font-medium", destructive && "text-destructive")}
          numberOfLines={1}
        >
          {label}
        </Text>
        {description ? (
          <Text className="text-sm text-muted-foreground" numberOfLines={2}>
            {description}
          </Text>
        ) : null}
      </View>
      {value ? (
        <Text className="max-w-[45%] text-sm text-muted-foreground" numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      {trailing}
      {onPress && !trailing ? (
        <Icon as={ChevronRight} className="size-4 text-muted-foreground" />
      ) : null}
    </>
  );
  const row = cn("min-h-11 flex-row items-center gap-2.5 px-3 py-2.5", disabled && "opacity-50");
  if (!onPress) return <View className={row}>{body}</View>;
  return (
    <Pressable
      role="button"
      pressScale={false}
      disabled={disabled}
      accessibilityLabel={value ? `${label}, ${value}` : label}
      accessibilityHint={description}
      onPress={onPress}
      className={cn(row, "active:bg-row-hover")}
    >
      {body}
    </Pressable>
  );
}
