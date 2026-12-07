import { attentionAgent } from "@substrate/contracts/agent-work/presentation/attention/inbox";
import { focusItemId } from "@substrate/contracts/notifications/inbox";

import { useState, type ReactNode } from "react";
import { RefreshControl, ScrollView, View } from "react-native";

import {
  attentionIcons,
  attentionReasons,
  invitationLabels,
  invitationSubject,
} from "./focus-labels";
import { UpdateRow } from "./update-row";
import { MotionRow } from "@/components/motion/list-motion";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import type { FocusItem, useFocus } from "@/features/inbox/focus";
import type { InboxLink } from "@/features/inbox/links";
import type { FocusWork, NotificationGroup } from "@/features/inbox/requests";
import type { useUpdateReads } from "@/features/inbox/updates";
import { recordIcons } from "@/features/messaging/references/record-icons";
import { formatDate } from "@/features/records/format";
import { EmptyState, ErrorState, LoadingRows, Notice } from "@/features/records/ui/states";
import type { QueryScope } from "@/queries/keys";
import { useTheme } from "@/theme/provider";
import {
  AlertTriangle,
  CheckCheck,
  ChevronRight,
  ListTodo,
  Mail,
  Repeat,
  type LucideIcon,
} from "lucide-react-native";

type Focus = ReturnType<typeof useFocus>;

function Section({
  title,
  count,
  action,
  children,
}: {
  title: string;
  count: number;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View className="gap-1">
      <View className="min-h-8 flex-row items-center justify-between gap-2 px-4">
        <Text className="text-xs font-medium text-muted-foreground" role="heading">
          {title} <Text className="text-xs font-normal text-muted-foreground">{count}</Text>
        </Text>
        {action}
      </View>
      <View className="gap-px px-1">{children}</View>
    </View>
  );
}

function FocusRow({
  subject,
  context,
  icon,
  onPress,
}: {
  subject: string;
  context: ReactNode;
  icon: LucideIcon;
  onPress: () => void;
}) {
  return (
    <MotionRow>
      <Pressable
        role="button"
        pressScale={false}
        onPress={onPress}
        accessibilityLabel={subject}
        className="min-h-12 flex-row items-center gap-2.5 rounded-lg px-3 py-2 active:bg-row-hover"
      >
        <Icon as={icon} className="size-4 text-muted-foreground" />
        <View className="min-w-0 flex-1">
          <Text className="text-sm font-medium" numberOfLines={1}>
            {subject}
          </Text>
          <Text className="text-xs text-muted-foreground" numberOfLines={1}>
            {context}
          </Text>
        </View>
        <Icon as={ChevronRight} className="size-4 text-muted-foreground" />
      </Pressable>
    </MotionRow>
  );
}

/** When the row is due: today, or overdue since its date. */
function DueLabel({ work, today }: { work: FocusWork; today: string }) {
  if (work.dueDate === today)
    return <Text className="text-xs text-muted-foreground">Due today</Text>;
  return (
    <Text className="text-xs text-muted-foreground">
      Overdue · <Text className="text-xs text-destructive">{formatDate(work.dueDate)}</Text>
    </Text>
  );
}

/** What needs the person now, by kind. Each row opens its detail; messages open their source. */
export function InboxFocus({
  scope,
  focus,
  messages,
  reads,
  today,
  onSelect,
  onOpenMessage,
  onAllTasks,
}: {
  scope: QueryScope;
  focus: Focus;
  messages: NotificationGroup[];
  reads: ReturnType<typeof useUpdateReads>;
  today: string;
  onSelect: (id: string) => void;
  onOpenMessage: (group: NotificationGroup, link: InboxLink) => void;
  onAllTasks: () => void;
}) {
  const { colors } = useTheme();
  const [pulling, setPulling] = useState(false);
  const select = (item: FocusItem) => onSelect(focusItemId(item));
  const decisions = focus.entries.length + focus.routines.length;
  const empty = !decisions && !messages.length && !focus.work.length && !focus.invitations.length;
  let body: ReactNode;
  if (focus.loading) body = <LoadingRows label="Loading your next actions" />;
  else if (empty && focus.error)
    body = <ErrorState error={null} noun="your focus" onRetry={() => void focus.retry()} />;
  else if (empty) body = <EmptyState icon={CheckCheck} title="Nothing needs your action" />;
  else
    body = (
      <View className="gap-6 py-3">
        {decisions > 0 ? (
          <Section title="Needs your decision" count={decisions}>
            {focus.entries.map((entry) => (
              <FocusRow
                key={entry.id}
                subject={entry.subject}
                context={`${attentionAgent(entry).name} · ${attentionReasons[entry.group]}`}
                icon={attentionIcons[entry.group]}
                onPress={() => select({ kind: "decision", entry })}
              />
            ))}
            {focus.routines.map((routine) => (
              <FocusRow
                key={routine.id}
                subject={routine.name}
                context={`${routine.agent.name} · Routine approval needed`}
                icon={Repeat}
                onPress={() => select({ kind: "routine", routine })}
              />
            ))}
          </Section>
        ) : null}
        {messages.length > 0 ? (
          <Section title="Messages for you" count={messages.length}>
            {messages.map((message) => (
              <UpdateRow
                key={message.groupKey}
                item={message}
                scope={scope}
                pending={reads.pending}
                onOpen={(link) => onOpenMessage(message, link)}
                onRead={(read) => reads.mark(message, read)}
              />
            ))}
          </Section>
        ) : null}
        {focus.work.length > 0 ? (
          <Section
            title="Due & overdue"
            count={focus.work.length}
            action={
              <Button variant="ghost" size="sm" className="min-h-8 px-2" onPress={onAllTasks}>
                <Text className="text-xs">All tasks</Text>
              </Button>
            }
          >
            {focus.work.map((row) => (
              <FocusRow
                key={row.entityId}
                subject={row.title}
                context={
                  <Text className="text-xs text-muted-foreground">
                    {row.context ?? "Deal"} · <DueLabel work={row} today={today} />
                  </Text>
                }
                icon={row.entityType === "task" ? ListTodo : recordIcons.deal}
                onPress={() => select({ kind: "work", work: row })}
              />
            ))}
          </Section>
        ) : null}
        {focus.invitations.length > 0 ? (
          <Section title="Invitations" count={focus.invitations.length}>
            {focus.invitations.map((invitation) => (
              <FocusRow
                key={focusItemId({ kind: "invitation", invitation })}
                subject={invitationSubject(invitation)}
                context={invitationLabels[invitation.kind].context}
                icon={Mail}
                onPress={() => select({ kind: "invitation", invitation })}
              />
            ))}
          </Section>
        ) : null}
      </View>
    );
  return (
    <ScrollView
      className="flex-1"
      contentContainerClassName="pb-6"
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          onRefresh={() => {
            setPulling(true);
            void focus.retry().finally(() => setPulling(false));
          }}
          tintColor={colors["muted-foreground"]}
          colors={[colors.primary]}
          progressBackgroundColor={colors.card}
        />
      }
    >
      {focus.error && !empty ? (
        <Notice icon={AlertTriangle}>Some actions may be missing or out of date.</Notice>
      ) : null}
      {body}
    </ScrollView>
  );
}
