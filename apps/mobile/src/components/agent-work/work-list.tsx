import type { WorkStatus } from "@substrate/contracts/agent-work/presentation/status";
import { formatRelativeTime } from "@substrate/contracts/format/date";

import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { WorkStatusTag } from "./work-ui";
import { MotionRow } from "@/components/motion";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { cn } from "@/lib/utils";
import { ArrowUpRight, ChevronDown, type LucideIcon } from "lucide-react-native";

export type WorkListRow = {
  id: string;
  subject: string;
  status: WorkStatus;
  context: string;
  createdAt: string;
  media?: ReactNode;
  summary?: string;
  result?: { label: string; onPress: () => void };
  actions?: ReactNode;
};

export type WorkListGroup = {
  label: string;
  accessibilityLabel: string;
  icon: LucideIcon;
  rows: WorkListRow[];
  footer?: ReactNode;
};

function WorkRow({
  row,
  icon,
  now,
  onSelect,
}: {
  row: WorkListRow;
  icon: LucideIcon;
  now: number;
  onSelect: (id: string) => void;
}) {
  return (
    <Pressable
      role="button"
      pressScale={false}
      accessibilityLabel={`${row.subject}, ${row.status.label}`}
      onPress={() => onSelect(row.id)}
      className="flex-row items-start gap-3 rounded-lg px-3 py-2.5 active:bg-row-hover"
    >
      <View className="mt-0.5 w-6 items-center">
        {row.media ?? <Icon as={icon} className="size-4 text-muted-foreground" />}
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <Text className="text-sm font-medium">{row.subject}</Text>
        {row.summary ? (
          <Text className="text-sm text-muted-foreground" numberOfLines={2}>
            {row.summary}
          </Text>
        ) : null}
        <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
          {row.context ? (
            <Text className="shrink text-xs text-muted-foreground" numberOfLines={1}>
              {row.context}
            </Text>
          ) : null}
          <Text className="text-xs text-muted-foreground" style={{ fontVariant: ["tabular-nums"] }}>
            {formatRelativeTime(row.createdAt, now)}
          </Text>
          {row.result ? (
            <Pressable
              role="link"
              pressScale={false}
              hitSlop={8}
              onPress={row.result.onPress}
              className="flex-row items-center gap-1"
            >
              <Text className="text-xs text-primary">{row.result.label}</Text>
              <Icon as={ArrowUpRight} className="size-3.5 text-primary" />
            </Pressable>
          ) : null}
        </View>
        <View className="flex-row flex-wrap items-center gap-2 pt-0.5">
          <WorkStatusTag status={row.status} />
          {row.actions}
        </View>
      </View>
    </Pressable>
  );
}

function SectionTitle({ group, open }: { group: WorkListGroup; open?: boolean }) {
  return (
    <View className="min-h-9 flex-row items-center gap-2 px-3">
      {open === undefined ? null : (
        <Icon
          as={ChevronDown}
          className={cn("size-4 text-muted-foreground", !open && "-rotate-90")}
        />
      )}
      <Text className="text-xs font-medium text-muted-foreground" accessibilityRole="header">
        {group.label}
      </Text>
      <Text className="text-xs text-muted-foreground">{group.rows.length}</Text>
    </View>
  );
}

function WorkListSection({
  group,
  collapsible,
  now,
  onSelect,
}: {
  group: WorkListGroup;
  collapsible: boolean;
  now: number;
  onSelect: (id: string) => void;
}) {
  const rows = (
    <View accessibilityLabel={group.accessibilityLabel} className="gap-1">
      {group.rows.map((row) => (
        <MotionRow key={row.id}>
          <WorkRow row={row} icon={group.icon} now={now} onSelect={onSelect} />
        </MotionRow>
      ))}
      {group.footer ? <View className="mt-2">{group.footer}</View> : null}
    </View>
  );
  const [open, setOpen] = useState(true);
  if (!collapsible)
    return (
      <View className="gap-1">
        <SectionTitle group={group} />
        {rows}
      </View>
    );
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger accessibilityLabel={`${group.label}, ${group.rows.length}`}>
        <SectionTitle group={group} open={open} />
      </CollapsibleTrigger>
      <CollapsibleContent>{rows}</CollapsibleContent>
    </Collapsible>
  );
}

/** Work in titled groups, each row with its status; empty groups are left out. */
export function WorkList({
  groups,
  now,
  onSelect,
  collapsible = false,
}: {
  groups: WorkListGroup[];
  now: number;
  onSelect: (id: string) => void;
  collapsible?: boolean;
}) {
  return (
    <View className="gap-6">
      {groups
        .filter((group) => group.rows.length)
        .map((group) => (
          <WorkListSection
            key={group.label}
            group={group}
            collapsible={collapsible}
            now={now}
            onSelect={onSelect}
          />
        ))}
    </View>
  );
}
