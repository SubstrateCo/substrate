import { useEffect, useState, type ReactNode } from "react";
import { View } from "react-native";

import { ActionSheet, type SheetAction } from "./sheet";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Text } from "@/components/ui/text";
import { Ellipsis, Pencil, X } from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";

/** A list's search, as the web toolbar's `type="search"` `Input`, with a clear button inside it. */
export function SearchBar({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <View className="border-b border-border px-4 py-2">
      <Input
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        autoCorrect={false}
        autoCapitalize="none"
        returnKeyType="search"
        accessibilityLabel={placeholder}
        className={value ? "pr-8" : undefined}
      />
      {value ? (
        <View className="absolute bottom-2 right-4 top-2 justify-center pr-1">
          <Button
            variant="ghost"
            size="icon-xs"
            onPress={() => onChange("")}
            accessibilityLabel="Clear search"
          >
            <Icon as={X} className="text-muted-foreground" />
          </Button>
        </View>
      ) : null}
    </View>
  );
}

/**
 * A record's header, as the web phone record sheet (`PageSheetHeader`): a 48dp bar with the
 * record's kind or location, its tools and Close as 44dp ghost buttons, then the record's name as
 * a `record` heading.
 */
export function DetailHeader({
  kind,
  title,
  icon,
  onClose,
  onEdit,
  actions = [],
  trailing,
}: {
  kind: string;
  title: string;
  icon?: LucideIcon;
  onClose?: () => void;
  onEdit?: () => void;
  actions?: SheetAction[];
  trailing?: ReactNode;
}) {
  const [menu, setMenu] = useState(false);
  return (
    <View>
      <View className="h-12 flex-row items-center gap-2 border-b border-border px-4">
        <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
          {icon ? <Icon as={icon} className="size-4 text-muted-foreground" /> : null}
          <Text className="shrink text-xs font-medium text-muted-foreground" numberOfLines={1}>
            {kind}
          </Text>
        </View>
        <View className="flex-row items-center gap-0.5">
          {trailing}
          {onEdit ? (
            <Button
              variant="ghost"
              size="icon"
              className="size-11"
              onPress={onEdit}
              accessibilityLabel={`Edit ${kind}`}
            >
              <Icon as={Pencil} />
            </Button>
          ) : null}
          {actions.length ? (
            <Button
              variant="ghost"
              size="icon"
              className="size-11"
              onPress={() => setMenu(true)}
              accessibilityLabel={`More ${kind} actions`}
            >
              <Icon as={Ellipsis} />
            </Button>
          ) : null}
          {onClose ? (
            <Button
              variant="ghost"
              size="icon"
              className="size-11"
              onPress={onClose}
              accessibilityLabel={`Close ${kind}`}
            >
              <Icon as={X} />
            </Button>
          ) : null}
        </View>
      </View>
      <Heading variant="record" numberOfLines={3} className="px-4 pb-1 pt-5">
        {title}
      </Heading>
      {menu ? <ActionSheet title={title} actions={actions} onClose={() => setMenu(false)} /> : null}
    </View>
  );
}

/** A list's header bar, as the web phone pane header: 48dp, a 14px medium title, its tools. */
export function ListToolbar({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <View className="h-12 flex-row items-center gap-2 border-b border-border px-4">
      <Heading variant="title" className="flex-1" numberOfLines={1}>
        {title}
      </Heading>
      {children ? <View className="flex-row items-center gap-0.5">{children}</View> : null}
    </View>
  );
}

export function useDebounced<T>(value: T, delay = 250) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}
