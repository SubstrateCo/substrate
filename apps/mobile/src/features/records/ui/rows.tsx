import { taskStatusLabels, type TaskStatus } from "@substrate/contracts/tasks";

import type { ComponentProps, ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { formatDate, overdue } from "../format";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Heading } from "@/components/ui/heading";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import {
  ChevronRight,
  Circle,
  CircleCheck,
  CircleDot,
  CircleX,
  Eye,
  Plus,
} from "lucide-react-native";
import type { LucideIcon } from "lucide-react-native";

/** A full-width list row that is a button: the web row target, flat and square, rising to its content. */
export function ListButton({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      variant="ghost"
      pressScale={false}
      {...props}
      className={cn("h-auto justify-start rounded-none border-0", className)}
    />
  );
}

export function Row({
  title,
  subtitle,
  leading,
  trailing,
  onPress,
  onLongPress,
  chevron = false,
  accessibilityLabel,
  muted = false,
  testID,
}: {
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  onPress?: () => void;
  /** More actions for the row, such as Copy. */
  onLongPress?: () => void;
  chevron?: boolean;
  accessibilityLabel?: string;
  muted?: boolean;
  testID?: string;
}) {
  const content = (
    <>
      {leading ? <View className="w-5 items-center">{leading}</View> : null}
      <View className="min-w-0 flex-1">
        <Text
          numberOfLines={1}
          className={cn("text-sm font-normal", muted && "text-muted-foreground line-through")}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text numberOfLines={1} className="text-xs font-normal text-muted-foreground">
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing ? <View className="flex-row items-center gap-1.5">{trailing}</View> : null}
      {chevron ? <Icon as={ChevronRight} className="size-4 text-muted-foreground" /> : null}
    </>
  );
  const className = "min-h-11 flex-row items-center gap-3 border-b border-border px-4 py-2";
  if (!onPress) return <View className={className}>{content}</View>;
  return (
    <ListButton
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityActions={
        onLongPress ? [{ name: "longpress", label: "More actions" }] : undefined
      }
      onAccessibilityAction={onLongPress ? () => onLongPress() : undefined}
      onPress={onPress}
      onLongPress={
        onLongPress
          ? () => {
              haptic("longPress");
              onLongPress();
            }
          : undefined
      }
      testID={testID}
      className={className}
    >
      {content}
    </ListButton>
  );
}

export function SectionHeader({
  title,
  count,
  action,
  tools,
}: {
  title: string;
  count?: number;
  action?: { label: string; onPress: () => void; icon?: LucideIcon };
  /** More section tools before the action, such as "Choose from Files". */
  tools?: ReactNode;
}) {
  return (
    <View className="min-h-8 flex-row items-center gap-2 px-4 pb-1 pt-4">
      <Heading variant="label" className="flex-1">
        {title}
        {count !== undefined ? `  ${count}` : ""}
      </Heading>
      {tools}
      {action ? (
        <Button
          variant="ghost"
          size="icon"
          onPress={action.onPress}
          accessibilityLabel={action.label}
        >
          <Icon as={action.icon ?? Plus} />
        </Button>
      ) : null}
    </View>
  );
}

/** Chip tones as web `Tag` tones: neutral and outline are `default`, accent is `success`. */
const chipFrames = {
  neutral: "border-border",
  outline: "border-border",
  accent: "border-border",
  danger: "border-destructive/40 bg-destructive/5",
} as const;
const chipTexts = {
  neutral: "text-muted-foreground",
  outline: "text-muted-foreground",
  accent: "text-success",
  danger: "text-destructive",
} as const;

/** A small bordered label, as the web `Tag`. */
export function Chip({
  label,
  tone = "neutral",
  icon,
}: {
  label: string;
  tone?: "neutral" | "accent" | "danger" | "outline";
  icon?: LucideIcon;
}) {
  return (
    <View
      className={cn(
        "flex-row items-center gap-1 rounded-md border px-1.5 py-0.5",
        chipFrames[tone],
      )}
    >
      {icon ? <Icon as={icon} className={cn("size-3", chipTexts[tone])} /> : null}
      <Text className={cn("text-xs", chipTexts[tone])} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const statusIcons: Record<TaskStatus, { icon: LucideIcon; className: string }> = {
  not_started: { icon: Circle, className: "text-muted-foreground" },
  in_progress: { icon: CircleDot, className: "text-primary" },
  in_review: { icon: Eye, className: "text-foreground" },
  completed: { icon: CircleCheck, className: "text-success" },
  canceled: { icon: CircleX, className: "text-muted-foreground" },
};

/** A task's status, as on the web: the icon carries the colour. */
export function TaskStatusIcon({ status, className }: { status: TaskStatus; className?: string }) {
  const { icon, className: color } = statusIcons[status];
  return (
    <Icon
      as={icon}
      className={cn("size-4", color, className)}
      accessibilityLabel={taskStatusLabels[status]}
    />
  );
}

export function DueChip({ value, open = true }: { value: string | null; open?: boolean }) {
  if (!value) return null;
  return <Chip label={formatDate(value)} tone={open && overdue(value) ? "danger" : "outline"} />;
}

export function Property({
  label,
  value,
  placeholder = "Not set",
  onPress,
  onLongPress,
}: {
  label: string;
  value?: string | null;
  placeholder?: string;
  onPress?: () => void;
  onLongPress?: () => void;
}) {
  const body = (
    <>
      <Text className="w-28 text-sm font-normal text-muted-foreground">{label}</Text>
      <Text
        className={cn("flex-1 text-sm font-normal", !value && "text-muted-foreground")}
        numberOfLines={2}
      >
        {value || placeholder}
      </Text>
      {onPress ? <Icon as={ChevronRight} className="size-4 text-muted-foreground" /> : null}
    </>
  );
  const className = "min-h-8 flex-row items-center gap-2 px-4 py-1.5";
  return onPress ? (
    <ListButton
      accessibilityLabel={`${label}: ${value || placeholder}`}
      onPress={onPress}
      onLongPress={onLongPress}
      className={className}
    >
      {body}
    </ListButton>
  ) : (
    <View className={className}>{body}</View>
  );
}

/**
 * Views of one list, such as CRM kinds, as the web `TabsList variant="line"`: 14px medium labels at
 * 60% foreground, the chosen one full foreground over a 2px line. It scrolls sideways when long.
 */
export function Segments<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly { value: T; label: string; count?: number }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={label}
      accessibilityRole="tablist"
      className="flex-none border-b border-border"
      contentContainerClassName="items-center gap-1 px-4"
    >
      {options.map((option) => {
        const selected = option.value === value;
        const text = selected ? "text-foreground" : "text-foreground/60 dark:text-muted-foreground";
        return (
          <Button
            key={option.value}
            variant="ghost"
            pressScale={false}
            role="tab"
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            aria-selected={selected}
            onPress={() => onChange(option.value)}
            className="h-10 gap-1.5 rounded-none px-1.5 active:bg-transparent"
          >
            <Text className={cn("text-sm font-medium", text)}>{option.label}</Text>
            {option.count !== undefined ? (
              <Text className={cn("text-sm font-medium", text)}>{option.count}</Text>
            ) : null}
            {selected ? (
              <View className="absolute bottom-0 left-0 right-0 h-0.5 bg-foreground" />
            ) : null}
          </Button>
        );
      })}
    </ScrollView>
  );
}

export function DetailSection({
  title,
  count,
  action,
  tools,
  children,
}: {
  title: string;
  count?: number;
  action?: { label: string; onPress: () => void; icon?: LucideIcon };
  tools?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View accessibilityLabel={title}>
      <SectionHeader title={title} count={count} action={action} tools={tools} />
      <View className="border-t border-border">{children}</View>
    </View>
  );
}
